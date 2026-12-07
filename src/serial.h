/*
#####################################################################################
# File: serial.h                                                                    #
# Project: tinyUPS                                                                  #
# File Created: Friday, 10th June 2022 8:44:02 pm                                   #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 12:43:02 pm                                  #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                      #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#ifndef SERIAL_H
#define SERIAL_H

#include "helpers.h"
#include "FS.h"
#include "FFat.h"
#include "eemem.h"
#include "ntpc.h"
#include "monitor.h"
#include "agent.h"
#include "flog.h"

extern void setAP();
extern void setSTA();

extern fLogClass logsys;

/**
 * @brief Visualize the FS structure
 *
 * @param dir
 * @param offset
 */
void printRoot(File dir, uint16_t &printed, uint8_t offset = 4)
{
    while (true)
    {
        fs::File entry = dir.openNextFile();
        if (!entry)
        {
            // no more files
            break;
        }
        printed++;
        // indent
        for (uint8_t i = 0; i < offset; i++)
        {
            __D(' ');
        }
        __D(entry.name());
        if (entry.isDirectory())
        {
            __DL('/');
            printRoot(entry, printed, offset + 2);
        }
        else
        {
            // print in columns
            uint8_t i = 0;
            while (i <= (17 - strlen(entry.name())))
            {
                __D(' ');
                i++;
            }
            // files have sizes, directories do not
            __D(' ');
            __DF("%ub\n", entry.size());
        }
        entry.close();
    }
}

/**
 * @brief Serial command responder
 *
 */
void serialLoop()
{
    if (Serial.available())
    {
        // can implement args here, split on space
        String buffer = Serial.readString();
        buffer.trim();
        if (buffer.length() == 0)
            return;

        __DF("> cmd: %s\n\n", buffer.c_str());
        if (buffer.startsWith("setapkey"))
        {
            // Never write cleartext Wi-Fi AP passphrase into persistent logs
            logsys.putts("(i) serial cmd: setapkey ***");
        }
        else
        {
            logsys.putts("(i) serial cmd: %s", buffer.c_str());
        }

        if (buffer.startsWith("?"))
        {
            __DL("(i) config, configreset, wlstatus, printfs, freemem, dropauth, uptime, modeap, modesta, setapkey, fanon, fanoff, battemp, reboot, genserial, id");
        }
        else if (buffer.startsWith("configreset"))
        {
            eemem.restore();
            scheduleReboot(true);
        }
        else if (buffer.startsWith("uptime"))
        {
            char uptime[68] = "";
            ntp.uptimeHR(uptime);
            __DL(uptime);
        }
        else if (buffer.startsWith("dropauth"))
        {
            uint8_t cleared = 0;
            for (uint8_t i = 0; i < session_t::MAX_SESSIONS; i++)
            {
                if (session.slots[i].token[0] != '\0')
                {
                    memset(session.slots[i].token, '\0', sizeof(session.slots[i].token));
                    session.slots[i].lastActivity = 0;
                    cleared++;
                }
            }
            if (cleared > 0)
            {
                __DF("  dropped %u active session(s)\n", cleared);
            }
            else
            {
                __DL("  there's no session yet\n");
            }
        }
        else if (buffer.startsWith("freemem"))
        {
            multi_heap_info_t mem;
            heap_caps_get_info(&mem, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
            __DF("  Total free bytes:  %.2f kb\n", (mem.total_free_bytes / 1000.0));   // total currently free in all non-continues blocks
            __DF("  Minimum free:      %.2f kb\n", (mem.minimum_free_bytes / 1000.0)); // minimum free ever
            __DF("  Largest free:      %.2f kb\n", (mem.largest_free_block / 1000.0)); // largest continues block to allocate big array
        }
        else if (buffer.startsWith("reboot"))
        {
            scheduleReboot();
        }
        else if (buffer.startsWith("formatfs"))
        {
            if (!FFat.format(false, (char *)("storage")))
                __DL("(!) error storage format");
            else
                __DL("\n  format done\n");
        }
        else if (buffer.startsWith("printfs"))
        {
            uint16_t total = 0;
            fs::File dir = FFat.open("/");
            printRoot(dir, total, 1);
            dir.close();
            if (total == 0)
            {
                __DL("\n    There is nothing to display here...\n");
            }
        }
        else if (buffer.startsWith("modeap"))
        {
            setAP();
        }
        else if (buffer.startsWith("modesta"))
        {
            setSTA();
        }
        else if (buffer.startsWith("setapkey"))
        {
            if (buffer.length() <= 9)
            {
                __DL(" (i) usage: setapkey yout_ap_key_length_12+");
                goto serial_loop_end;
            }
            String key = buffer.substring(buffer.lastIndexOf(' ') + 1);
            if (key.length() < 12)
            {
                __DL(" (i) AP key length must be 12+ symbols long");
                goto serial_loop_end;
            }
            strlcpy(config.apkey, key.c_str(), sizeof(config.apkey));
            eemem.commit();
            __DF(" (i) new AP key: %s\n", key.c_str());
            scheduleReboot(true);
        }
        else if (buffer.startsWith("config"))
        {
            __DF(" admLogin = %s\n admPassw = %s\n ssid = %s\n ssidkey = %s\n apkey = %s\n authTimeoutMax = %d\n ntpServer = %s\n ntpServerFB = %s\n"
                 " ntpSyncInterval = %d\n ntpTimeOffset = %d\n ntpDaylightOffset = %ld\n snmpGetCN = %s\n snmpSetCN = %s\n snmpTrapCN = %s\n"
                 " snmpPort = %d\n snmpTrapPort = %d\n batteryTempLT = %.2f\n batteryTempUT = %.2f\n deviceTempLT = %.2f\n deviceTempUT = %.2f\n"
                 " BatteryLastReplaceDate = %s\n sysContact = %s\n sysLocation = %s\n upsSerialNumber = %s\n upsAdvConfigLowBatteryRunTime = %d\n"
                 " upsAdvConfigReturnDelay = %d\n upsAdvConfigShutoffDelay = %d\n",
                 config.admLogin,
                 config.admPassw,
                 config.ssid,
                 config.ssidkey,
                 config.apkey,
                 config.authTimeoutMax,
                 config.ntpServer,
                 config.ntpServerFB,
                 config.ntpSyncInterval,
                 config.ntpTimeOffset,
                 config.ntpDaylightOffset,
                 config.snmpGetCN,
                 config.snmpSetCN,
                 config.snmpTrapCN,
                 config.snmpPort,
                 config.snmpTrapPort,
                 config.batteryTempLT,
                 config.batteryTempUT,
                 config.deviceTempLT,
                 config.deviceTempUT,
                 config.BatteryLastReplaceDate,
                 config.sysContact,
                 config.sysLocation,
                 config.upsSerialNumber,
                 config.upsAdvConfigLowBatteryRunTime,
                 config.upsAdvConfigReturnDelay,
                 config.upsAdvConfigShutoffDelay);
        }
        else if (buffer.startsWith("wlstatus"))
        {
            switch (WiFi.getMode())
            {
            case WIFI_MODE_AP:
            case WIFI_MODE_APSTA:
                __DF(" (i) mode: AP ssid: %s IP: %s Key: %s\n", WiFi.softAPSSID().c_str(), (WiFi.softAPIP()).toString().c_str(), config.apkey);
                break;
            case WIFI_MODE_STA:
                __DF(" (i) mode: STA MAC: %s IP: %s\n", WiFi.macAddress().c_str(), (WiFi.localIP()).toString().c_str());
                break;
            default:
                __DL(" (!) WiFi is in unknown state");
                break;
            }
        }
        else if (buffer.startsWith("fanon"))
        {
            __DL(" (i) switching cooler on");
            monitor.coolingSwitchOn();
        }
        else if (buffer.startsWith("fanoff"))
        {
            __DL(" (i) switching cooler off");
            monitor.coolingSwitchOff();
        }
        else if (buffer.startsWith("battemp"))
        {
            analog_thermistor_data_t td;
            float adcVal = monitor.readADCmV();
            monitor.mVtoCelsius(adcVal, &td);
            __DF("  Rth = %.2f Ohm(s)\n", td.Rth);
            __DF("  Temp = %.2f°C\n", td.temp);
        }
        else if (buffer.startsWith("genserial"))
        {
            if (WiFi.status() != WL_CONNECTED)
            {
                __DL("(!) internet connection required");
                goto serial_loop_end;
            }
            char b[10] = {0};
            uint16_t salt = static_cast<uint16_t>(random(10000, 0xFFFF));
            ntp.getDatetime(b, "%Y%m%d", sizeof(b));
            snprintf(config.upsSerialNumber, sizeof(config.upsSerialNumber), "%.8s.%u", b, salt);
            __DF(" (i) ups serial number: %s\n", config.upsSerialNumber);
            eemem.commit();
        }
        else if (buffer.startsWith("id"))
        {
            __DF("   tinyUPS core v.%s, ui v.%s\n", IdentFirmwareRevision, IdentWebUIRevision);
        }
        else
        {
            __DL(" .(o_0). "); // tiny confused
        }
    serial_loop_end:
        __DL();
    }
}

#endif // SERIAL_H
