/*
#####################################################################################
# File: main.cpp                                                                    #
# File Created: Monday, 22nd May 2023 3:50:32 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Tuesday, 18th August 2026 6:27:41 pm                               #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include <sys/random.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include "helpers.h"
#include "FS.h"
#include <LittleFS.h>
#include "eemem.h"
#include "httpd.h"
#include "serial.h"
#include "monitor.h"
#include "agent.h"
#include "flog.h"
#include "ntpc.h"

#if ((WIFI_RECONNECT_METHOD == 2) || (WIFI_RECONNECT_METHOD == 3))
static unsigned long _last_connection_update = 0;
#endif
static unsigned long _last_sta_retry = 0;
static uint8_t _sta_retry_count = 0;
static unsigned long _reboot_scheduled_at = 0;
static unsigned long _reboot_delay_ms = 2000UL;
static bool _wifi_events_registered = false;

config_t config;
session_t session;
eeMemClass eemem;
monitor_data_t monitorData;
common_event_t systemEvent;
MonitorClass monitor;
AgentClass snmpagent;
AsyncWebServer httpd(80);
fLogClass logsys(_sysLogPath, SYSTEM_LOG_SIZE);
fLogClass logsnmp(_snmpLogPath, SNMP_LOG_SIZE);
fLogClass logTempMon(_logTempMonPath, MTEMP_LOG_SIZE);
fLogClass logDataMon(_logDataMonPath, MDATA_LOG_SIZE);
NTPClientClass ntp;

/**
 * @brief Custom system reset function (rollover-safe elapsed time check)
 */
void systemReboot()
{
    if (_reboot_scheduled_at != 0 && (millis() - _reboot_scheduled_at) >= _reboot_delay_ms)
    {
        if (systemEvent.isActiveFilesystem)
        {
            // Ensure queued OTA/shutdown events can drain to LittleFS even after an upgrade
            systemEvent.updateInProgress = false;
            logsys.flushQueue();
            logsnmp.flushQueue();
            logsys.put("-- reboot --");
            LittleFS.end();
            systemEvent.isActiveFilesystem = false;
        }
        snmpagent.kill();
        __DL("(!) reboot...");
        ESP.restart();
    }
}

/**
 * @brief Setup timer for upcoming reboot
 *
 * @param now true = immediate reboot on next loop tick; false = 2s grace period to flush HTTP replies
 */
void scheduleReboot(bool now)
{
    if (_reboot_scheduled_at == 0)
    {
        _reboot_delay_ms = now ? 0UL : 2000UL;
        _reboot_scheduled_at = millis();
        // Ensure _reboot_scheduled_at is never 0 (sentinel for unscheduled)
        if (_reboot_scheduled_at == 0)
            _reboot_scheduled_at = 1;
        __DL("(i) reboot has been scheduled...");
    }
}

/**
 * @brief Unified WiFi event handler (registered once in setup()).
 *        Runs inside ESP-IDF sys_evt task (small stack) — MUST NOT allocate heap
 *        or perform blocking LittleFS I/O; uses stack buffers and logsys.enqueuets().
 *
 * @param e
 */
void wifiEventHandler(arduino_event_t *e)
{
    char b[24] = {0};

    if (e->event_id == ARDUINO_EVENT_WIFI_AP_STACONNECTED)
    {
        snprintf(b, sizeof(b), "%02X:%02X:%02X:%02X:%02X:%02X",
                 e->event_info.wifi_ap_staconnected.mac[0],
                 e->event_info.wifi_ap_staconnected.mac[1],
                 e->event_info.wifi_ap_staconnected.mac[2],
                 e->event_info.wifi_ap_staconnected.mac[3],
                 e->event_info.wifi_ap_staconnected.mac[4],
                 e->event_info.wifi_ap_staconnected.mac[5]);
#ifdef DEBUG
        __DF("(i) %s connected, %d total\n", b, WiFi.softAPgetStationNum());
#endif
        logsys.enqueuets("(i) %s connected, %d total", b, WiFi.softAPgetStationNum());
    }
    else if (e->event_id == ARDUINO_EVENT_WIFI_AP_STADISCONNECTED)
    {
        snprintf(b, sizeof(b), "%02X:%02X:%02X:%02X:%02X:%02X",
                 e->event_info.wifi_ap_stadisconnected.mac[0],
                 e->event_info.wifi_ap_stadisconnected.mac[1],
                 e->event_info.wifi_ap_stadisconnected.mac[2],
                 e->event_info.wifi_ap_stadisconnected.mac[3],
                 e->event_info.wifi_ap_stadisconnected.mac[4],
                 e->event_info.wifi_ap_stadisconnected.mac[5]);
#ifdef DEBUG
        __DF("(i) %s disconnected, %d left\n", b, WiFi.softAPgetStationNum());
#endif
        logsys.enqueuets("(i) %s disconnected, %d left", b, WiFi.softAPgetStationNum());
    }
    else if (e->event_id == ARDUINO_EVENT_WIFI_STA_GOT_IP)
    {
        // Network is truly usable only after DHCP assigns an IP
#ifdef DEBUG
        __DF("(i) connected to AP, IP: %s\n", WiFi.localIP().toString().c_str());
#endif
        logsys.enqueuets("(i) connected to AP, IP: %s", WiFi.localIP().toString().c_str());
        systemEvent.wifiAPConnectSuccess = true;
        systemEvent.wifiIsInAPMode = false;
        _sta_retry_count = 0;
    }
    else if (e->event_id == ARDUINO_EVENT_WIFI_STA_DISCONNECTED ||
             e->event_id == ARDUINO_EVENT_WIFI_STA_LOST_IP)
    {
#ifdef DEBUG
        __DL("(i) disconnected from AP");
#endif
        // Log only an active-link drop so repeated reconnect retries do not flood logsys
        if (systemEvent.wifiAPConnectSuccess)
        {
            logsys.enqueuets("(!) disconnected from AP");
        }
        systemEvent.wifiAPConnectSuccess = false;
    }
}

/**
 * @brief Initialize AP for setup / fallback mode
 */
void setAP()
{
    char _ssid[28] = {0};
    long salt = random(1000UL, 9999UL);
    snprintf(_ssid, sizeof(_ssid), "%s.%ld", sysModel, salt);
#ifdef DEBUG
    __DL("(i) setting AP");
#endif
    WiFi.disconnect();
    WiFi.mode(WIFI_MODE_APSTA);
    WiFi.softAP(_ssid, config.apkey);
    logsys.enqueuets("(i) AP started: %s", _ssid);
#ifdef DEBUG
    __DL("(i) AP started");
#endif
    systemEvent.wifiIsInAPMode = true;
#if ((WIFI_RECONNECT_METHOD == 2) || (WIFI_RECONNECT_METHOD == 3))
    _last_connection_update = millis();
#endif
}

/**
 * @brief Non-blocking STA initialization (connection completion is tracked by wifiEventHandler)
 */
void setSTA()
{
#ifdef DEBUG
    __DL("(i) setting up STA");
#endif
    if (strlen(config.ssid) == 0)
    {
        __DL("(!) no ssid");
        logsys.enqueuets("(!) STA init failed: empty SSID");
        return;
    }
    WiFi.softAPdisconnect(true);
    WiFi.disconnect();
    WiFi.mode(WIFI_MODE_STA);
    WiFi.setSleep(WIFI_PS_NONE);
#if WIFI_RECONNECT_METHOD == 4
    WiFi.setAutoReconnect(true);
#endif
    WiFi.begin(config.ssid, config.ssidkey);
    systemEvent.wifiIsInAPMode = false;
    _sta_retry_count = 0;
    _last_sta_retry = millis();
#if ((WIFI_RECONNECT_METHOD == 2) || (WIFI_RECONNECT_METHOD == 3))
    _last_connection_update = millis();
#endif
}

/**
 * @brief Non-blocking Wi-Fi state machine with exponential STA backoff
 *        (15s, 30s, 60s, 60s, 60s = ~3m45s) before falling back to AP mode.
 */
static void wifiManageConnection()
{
    if (systemEvent.wifiAPConnectSuccess)
    {
        // Initialize SNMP agent once network IP is active (rate-limited if UDP bind fails)
        if (!systemEvent.isActiveSnmpAgent)
        {
            static unsigned long _lastSnmpInitRetry = 0;
            if (_lastSnmpInitRetry == 0 || (millis() - _lastSnmpInitRetry >= 30000UL))
            {
                _lastSnmpInitRetry = millis();
                if (snmpagent.init() == OKAY)
                {
                    _lastSnmpInitRetry = 0;
                }
            }
        }
        return;
    }

#if WIFI_RECONNECT_METHOD == 2
    // In AP fallback mode with no active setup clients, periodically retry configured STA
    if (systemEvent.wifiIsInAPMode && strlen(config.ssid) != 0 && WiFi.softAPgetStationNum() == 0 &&
        (_last_connection_update == 0 || (millis() - _last_connection_update >= 120000UL)))
    {
        logsys.enqueuets("(i) AP idle; retrying STA (%s)", config.ssid);
        _sta_retry_count = 0;
        setSTA();
        return;
    }
#endif

#if ((WIFI_RECONNECT_METHOD == 1) || (WIFI_RECONNECT_METHOD == 2) || (WIFI_RECONNECT_METHOD == 3))
    if (!systemEvent.wifiIsInAPMode && strlen(config.ssid) != 0)
    {
        static const unsigned long STA_RETRY_BACKOFF_MS[5] = {15000UL, 30000UL, 60000UL, 60000UL, 60000UL};
        unsigned long retryInterval = (WIFI_RECONNECT_METHOD == 3)
                                          ? 120000UL
                                          : STA_RETRY_BACKOFF_MS[(_sta_retry_count < 5) ? _sta_retry_count : 4];
        if (millis() - _last_sta_retry >= retryInterval)
        {
            _last_sta_retry = millis();
            _sta_retry_count++;
#if ((WIFI_RECONNECT_METHOD == 1) || (WIFI_RECONNECT_METHOD == 2))
            if (_sta_retry_count >= 5)
            {
                logsys.enqueuets("(!) STA reconnect failed (%d tries), entering AP fallback", _sta_retry_count);
                _sta_retry_count = 0;
                setAP();
                return;
            }
#endif
            WiFi.reconnect();
        }
    }
#endif
}

/**
 * @brief Hardware and service setup
 */
void setup()
{
#if defined(DEBUG_ESP_PORT)
    Serial.begin(SERIAL_BAUD);
#endif

    // Register unified Wi-Fi event listener once for the entire device lifetime
    if (!_wifi_events_registered)
    {
        WiFi.onEvent(wifiEventHandler);
        _wifi_events_registered = true;
    }

    // Load NVS config early so AP/STA credentials are available even if LittleFS fails
    status_t cfgStatus = eemem.init();

    // Init LittleFS storage (formatOnFail = false so corrupted storage triggers safe OTA recovery)
    bool fsReady = LittleFS.begin(false, "/littlefs", 16U, "spiffs");
    if (!fsReady)
    {
        __DL("(!) storage mount failed - entering safe recovery mode");
    }
    else
    {
#if defined(DEBUG) && DEBUG != 6
        unsigned int totalBytes = LittleFS.totalBytes();
        unsigned int usedBytes = LittleFS.usedBytes();
        __DL("File system info:");
        __DF("  Total space:      %u byte\n", totalBytes);
        __DF("  Total space used: %u byte\n", usedBytes);
#endif
        if ((!LittleFS.exists(_logDirPath) && !LittleFS.mkdir(_logDirPath)) ||
            (!LittleFS.exists(_dataDirPath) && !LittleFS.mkdir(_dataDirPath)))
        {
            __DL("(!) make log/data dir failed");
            fsReady = false;
        }
    }

    systemEvent.isActiveFilesystem = fsReady;

    if (fsReady)
    {
        logsys.touch();
        logsnmp.touch();
        logTempMon.touch();
        logDataMon.touch();

        if (cfgStatus == ERR)
        {
            logsys.putts("(!!) NVS config init failed");
        }
        else if (cfgStatus == NOT)
        {
            logsys.putts("(!) NVS config reset to defaults");
        }

        const char *resetReason = nullptr;
        switch (esp_reset_reason())
        {
        case ESP_RST_PANIC:    resetReason = "panic"; break;
        case ESP_RST_INT_WDT:  resetReason = "int WDT"; break;
        case ESP_RST_TASK_WDT: resetReason = "task WDT"; break;
        case ESP_RST_WDT:      resetReason = "WDT"; break;
        case ESP_RST_BROWNOUT: resetReason = "brownout"; break;
        default: break;
        }
        if (resetReason != nullptr)
        {
            logsys.putts("(!!) previous reset: %s", resetReason);
        }
    }

    // Initialize UPS hardware monitor (fan control + SPI slave)
    if (monitor.init() == OKAY)
    {
        __DL("(i) hardware monitor init done");
    }

    // Wi-Fi initialization
    if (strlen(config.ssid) == 0)
    {
        if (fsReady)
            logsys.put("-- init AP --");
        setAP();
    }
    else
    {
        if (fsReady)
            logsys.put("-- init STA --");
        setSTA();
    }

    // Start full web server or minimal OTA recovery server if storage mount failed
    if (fsReady)
    {
        httpdInit();
    }
    else
    {
        httpdInitSafeMode();
    }

    // Subscribe main loopTask to ESP-IDF Task Watchdog for automatic recovery on hangs
    if (esp_task_wdt_status(NULL) != ESP_OK)
    {
        esp_task_wdt_add(NULL);
    }
}

/**
 * @brief Main non-blocking cooperative loop
 */
void loop()
{
    if (!systemEvent.updateInProgress)
    {
#if defined(DEBUG_ESP_PORT)
        serialLoop();
#endif
        if (systemEvent.isActiveFilesystem)
        {
            // Flush deferred logs queued by AsyncTCP or WiFi event tasks
            logsys.flushQueue();
            logsnmp.flushQueue();

            static bool _ntpFailLogged = false;
            status_t ntpStatus = ntp.loop();
            if (ntpStatus == OKAY)
            {
                _ntpFailLogged = false;
                logsys.putts("(i) %s sync: tz(%i) dl(%ld)", config.ntpServer, config.ntpTimeOffset,
                             static_cast<long>(config.ntpDaylightOffset));
#if defined(DEBUG) && DEBUG != 6
                __DF("(i) %s sync: tz(%i) dl(%ld)\n", config.ntpServer, config.ntpTimeOffset,
                     static_cast<long>(config.ntpDaylightOffset));
#endif
            }
            else if (ntpStatus == NTP_SYNC_ERR && !_ntpFailLogged)
            {
                _ntpFailLogged = true;
                logsys.putts("(!) NTP sync failed (%s / %s)", config.ntpServer, config.ntpServerFB);
            }
        }

        // Always keep cooling and UPS SPI telemetry active even if FS failed
        monitor.loop();
        optimistic_yield(5);

        wifiManageConnection();

        if (systemEvent.wifiAPConnectSuccess && systemEvent.isActiveSnmpAgent)
        {
            snmpagent.loop();
        }

        httpdLoop();
    }

    systemReboot();
    esp_task_wdt_reset();
}
