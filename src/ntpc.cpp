/*
#####################################################################################
# File: ntpc.cpp                                                                    #
# Project: tinyUPS                                                                  #
# File Created: Monday, 6th June 2022 9:34:40 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 1:24:26 am                                   #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "ntpc.h"
#include <cstring>

/**
 * @brief Periodic NTP synchronization routine called from loop()
 *
 * @return OKAY on successful sync, NTP_SYNC_ERR on timeout/failure, NTP_SYNC_INTL otherwise
 */
status_t NTPClientClass::loop()
{
    if (systemEvent.wifiAPConnectSuccess && WiFi.status() == WL_CONNECTED)
    {
        unsigned long nowMs = millis();
        unsigned long syncIntervalMs = static_cast<unsigned long>(config.ntpSyncInterval) * 1000UL;

        // Run immediately on first connect, when requested via config update, when interval elapses,
        // or retry every 60s if the initial SNTP sync has not succeeded yet.
        bool retryInitial = !_hasSyncedOnce && (_last_update == 0 || (nowMs - _last_update >= 60000UL));
        if (_syncRequested || retryInitial || (_hasSyncedOnce && (nowMs - _last_update >= syncIntervalMs)))
        {
            _syncRequested = false;
            status_t s = forceUpdate();
            _last_update = millis();
            if (s == OKAY)
            {
                _hasSyncedOnce = true;
            }
            return s;
        }
    }
    return NTP_SYNC_INTL;
}

/**
 * @brief returns seconds since 1970
 *
 * @return time_t
 */
time_t NTPClientClass::getEpoch()
{
    time_t now = 0;
    time(&now);
    return now;
}

/**
 * @brief Synchronize system RTC with configured NTP servers
 */
status_t NTPClientClass::forceUpdate()
{
    // Use signed 3600L so negative UTC offsets (e.g. -5) do not promote to huge unsigned values
    long tzOffsetSec = static_cast<long>(config.ntpTimeOffset) * 3600L;
    configTime(tzOffsetSec, config.ntpDaylightOffset, config.ntpServer, config.ntpServerFB);

    struct tm timeinfo;
    // Cap blocking wait at 2000 ms so loopTask and TWDT remain responsive
    if (!getLocalTime(&timeinfo, 2000))
    {
#if DEBUG == 2
        __DL("(!) failed to retrieve local time\n");
#endif
        return NTP_SYNC_ERR;
    }
#if DEBUG == 2
    __DF("%s update, tz(%i)\n", config.ntpServer, config.ntpTimeOffset);
#endif

    // Record boot epoch once after first valid SNTP sync for accurate uptime calculations
    time_t timeSinceEpoch = time(nullptr);
    if (_startTime == 0 && timeSinceEpoch > 1600000000L)
    {
        _startTime = timeSinceEpoch - static_cast<time_t>(millis() / 1000UL);
    }
    return OKAY;
}

/**
 * @brief Formatted date & time string or "_" if not synchronized with NTP yet
 *
 * @param b
 * @param format
 * @param maxLen
 */
void NTPClientClass::getDatetime(char *b, const char *format, size_t maxLen)
{
    if (b == nullptr || maxLen == 0)
        return;

    if (WiFi.status() == WL_CONNECTED && _startTime != 0)
    {
        struct tm timeinfo = getTS();
        if (format == nullptr)
        {
            format = formatDatetime;
        }
        char ds[64] = {0};
        size_t n = strftime(ds, sizeof(ds), format, &timeinfo);
        if (n > 0)
        {
            strlcpy(b, ds, maxLen);
            return;
        }
    }
    strlcpy(b, "_", maxLen);
}

/**
 * @brief Current epoch timestamp to character array ("0" if not synced)
 *
 * @param b (at least 24 bytes)
 */
void NTPClientClass::timestampToString(char *b)
{
    if (b == nullptr)
        return;

    if (WiFi.status() == WL_CONNECTED && _startTime != 0)
    {
        time_t e = this->getEpoch();
        snprintf(b, 24, "%lld", static_cast<long long>(e));
    }
    else
    {
        strcpy(b, "0");
    }
}

/**
 * @brief Returns timestamp in seconds or 0 if not synchronized
 *
 * @return unsigned long
 */
unsigned long NTPClientClass::getTimestamp()
{
    if (WiFi.status() == WL_CONNECTED && _startTime != 0)
    {
        return static_cast<unsigned long>(this->getEpoch());
    }
    return 0;
}

/**
 * @brief Returns device uptime in hundredths of a second (SNMP TimeTicks)
 *
 * @return unsigned long
 */
unsigned long NTPClientClass::uptimeSNMP()
{
    if (_startTime != 0)
    {
        time_t diff = this->getEpoch() - _startTime;
        if (diff > 0)
        {
            return static_cast<unsigned long>(diff) * 100UL;
        }
    }
    return (millis() / 10UL);
}

/**
 * @brief Device uptime in human readable format
 *
 * @param buffer
 * @param maxLen
 */
void NTPClientClass::uptimeHR(char *buffer, size_t maxLen)
{
    if (buffer == nullptr || maxLen == 0)
        return;

    buffer[0] = '\0';
    unsigned long upt = uptimeSeconds();
    if (upt == 0)
    {
        strlcpy(buffer, "0 sec", maxLen);
        return;
    }

    char tmp[68] = {0};
    if (upt >= _sec_in_year)
    {
        unsigned long year = upt / _sec_in_year;
        upt %= _sec_in_year;
        val2str(year, tmp);
        strlcat(tmp, " year ", sizeof(tmp));
    }
    if (upt >= _sec_in_day)
    {
        unsigned long day = upt / _sec_in_day;
        upt %= _sec_in_day;
        val2str(day, tmp);
        strlcat(tmp, " day ", sizeof(tmp));
    }
    if (upt >= 3600UL)
    {
        unsigned long hour = upt / 3600UL;
        upt %= 3600UL;
        val2str(hour, tmp);
        strlcat(tmp, " hrs ", sizeof(tmp));
    }
    if (upt >= 60UL)
    {
        unsigned long min = upt / 60UL;
        upt %= 60UL;
        val2str(min, tmp);
        strlcat(tmp, " min ", sizeof(tmp));
    }
    if (upt > 0)
    {
        val2str(upt, tmp);
        strlcat(tmp, " sec", sizeof(tmp));
    }
    strlcpy(buffer, tmp, maxLen);
}

/**
 * @brief Returns uptime in seconds
 *
 * @return unsigned long
 */
unsigned long NTPClientClass::uptimeSeconds()
{
    if (_startTime != 0)
    {
        time_t diff = getEpoch() - _startTime;
        if (diff > 0)
        {
            return static_cast<unsigned long>(diff);
        }
    }
    return millis() / 1000UL;
}

/**
 * @brief Returns local time data thread-safely (without global static localtime())
 *
 * @return tm
 */
tm NTPClientClass::getTS()
{
    struct tm timeinfo = {};
    time_t now = 0;
    time(&now);
    localtime_r(&now, &timeinfo);
    return timeinfo;
}
