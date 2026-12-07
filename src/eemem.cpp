/*
#####################################################################################
# File: eemem.cpp                                                                   #
# Project: tinyUPS                                                                  #
# File Created: Tuesday, 31st May 2022 8:50:35 pm                                   #
# Author: Sergey Ko                                                                 #
# Last Modified: Tuesday, 18th March 2025 11:44:00 pm                               #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "eemem.h"
#include <cstdlib>
#include <cstring>

/**
 * @brief Helper to safely update a fixed-size C string in config_t.
 *        Uses strlcpy so trailing bytes from longer previous strings are never retained
 *        and oversized HTTP inputs can never overflow adjacent config fields.
 */
static bool updateStringField(char *dest, size_t destSize, const char *value)
{
    if (value == nullptr || destSize == 0)
        return false;
    size_t vs = strlen(value);
    if (vs == 0 || vs >= destSize || strcmp(dest, value) == 0)
        return false;
    strlcpy(dest, value, destSize);
    return true;
}

/**
 * @brief Open NVS Preferences namespace
 */
bool eeMemClass::begin()
{
    if (!pref.begin(eepromFName, false))
    {
        __DL("(!) eemem init failed");
        return false;
    }
    return true;
}

/**
 * @brief Close NVS Preferences namespace
 */
void eeMemClass::end()
{
    pref.end();
}

/**
 * @brief Load configuration from NVS or initialize defaults if empty / size-mismatched
 */
status_t eeMemClass::init()
{
    if (!begin())
        return ERR;

    status_t res = OKAY;
    size_t cfgS = pref.getBytesLength(eepromFName);
    if (cfgS != sizeof(config))
    {
        // Guard against empty NVS or firmware struct size mismatch to prevent .bss overflow
        __DL("(!) eemem empty or size mismatch, writing defaults");
        pref.clear();
        pref.putBytes(eepromFName, &config, sizeof(config));
        res = NOT;
    }
    else
    {
        config_t tmp;
        size_t readBytes = pref.getBytes(eepromFName, &tmp, sizeof(tmp));
        if (readBytes == sizeof(config))
        {
            memcpy(&config, &tmp, sizeof(config));
        }
        else
        {
            res = ERR;
        }
    }
    end();
    return res;
}

/**
 * @brief Restore eemem factory defaults
 */
void eeMemClass::restore()
{
    config_t cf;
    if (!begin())
        return;
    pref.clear();
    pref.putBytes(eepromFName, &cf, sizeof(cf));
    end();
}

/**
 * @brief Persist current in-memory config struct to NVS
 */
bool eeMemClass::commit()
{
    if (!begin())
        return false;
    size_t written = pref.putBytes(eepromFName, &config, sizeof(config));
    end();
    return (written == sizeof(config));
}

bool eeMemClass::setSSID(const char *value)
{
    return updateStringField(config.ssid, sizeof(config.ssid), value);
}

bool eeMemClass::setSSIDKEY(const char *value)
{
    return updateStringField(config.ssidkey, sizeof(config.ssidkey), value);
}

bool eeMemClass::setAdmLogin(const char *value)
{
    return updateStringField(config.admLogin, sizeof(config.admLogin), value);
}

bool eeMemClass::setAdmPassw(const char *value)
{
    return updateStringField(config.admPassw, sizeof(config.admPassw), value);
}

bool eeMemClass::setApKey(const char *value)
{
    return updateStringField(config.apkey, sizeof(config.apkey), value);
}

bool eeMemClass::setNTPServer(const char *value)
{
    return updateStringField(config.ntpServer, sizeof(config.ntpServer), value);
}

bool eeMemClass::setNTPServerFB(const char *value)
{
    return updateStringField(config.ntpServerFB, sizeof(config.ntpServerFB), value);
}

bool eeMemClass::setNTPSyncInterval(uint16_t &value)
{
    if (value >= 60 && config.ntpSyncInterval != value)
    {
        config.ntpSyncInterval = value;
        return true;
    }
    return false;
}

bool eeMemClass::setNTPTimeOffset(const char *value)
{
    if (value == nullptr || strlen(value) == 0)
        return false;
    long b = strtol(value, nullptr, 10);
    // Clamp UTC hour offset to valid timezone range [-12, +14]
    if (b < -12 || b > 14)
        return false;
    if (config.ntpTimeOffset != static_cast<int8_t>(b))
    {
        config.ntpTimeOffset = static_cast<int8_t>(b);
        return true;
    }
    return false;
}

bool eeMemClass::setNTPDaylightOffset(const char *value)
{
    if (value == nullptr || strlen(value) == 0)
        return false;
    int32_t b = static_cast<int32_t>(strtol(value, nullptr, 10));
    if (config.ntpDaylightOffset != b)
    {
        config.ntpDaylightOffset = b;
        return true;
    }
    return false;
}

bool eeMemClass::setBatteryTempLT(float &value)
{
    if (config.batteryTempLT != value)
    {
        config.batteryTempLT = value;
        return true;
    }
    return false;
}

bool eeMemClass::setBatteryTempUT(float &value)
{
    if (config.batteryTempUT != value)
    {
        config.batteryTempUT = value;
        return true;
    }
    return false;
}

bool eeMemClass::setDeviceTempLT(float &value)
{
    if (config.deviceTempLT != value)
    {
        config.deviceTempLT = value;
        return true;
    }
    return false;
}

bool eeMemClass::setDeviceTempUT(float &value)
{
    if (config.deviceTempUT != value)
    {
        config.deviceTempUT = value;
        return true;
    }
    return false;
}

bool eeMemClass::setSNMPPort(uint16_t &value)
{
    if (value > 0 && config.snmpPort != value)
    {
        config.snmpPort = value;
        return true;
    }
    return false;
}

bool eeMemClass::setSNMPTrapPort(uint16_t &value)
{
    if (value > 0 && config.snmpTrapPort != value)
    {
        config.snmpTrapPort = value;
        return true;
    }
    return false;
}

bool eeMemClass::setUPSAdvConfigShutoffDelay(uint16_t &value)
{
    if (config.upsAdvConfigShutoffDelay != value)
    {
        config.upsAdvConfigShutoffDelay = value;
        return true;
    }
    return false;
}

bool eeMemClass::setUPSAdvConfigReturnDelay(uint16_t &value)
{
    if (config.upsAdvConfigReturnDelay != value)
    {
        config.upsAdvConfigReturnDelay = value;
        return true;
    }
    return false;
}

bool eeMemClass::setUPSAdvConfigLowBatteryRunTime(uint8_t &value)
{
    if (config.upsAdvConfigLowBatteryRunTime != value)
    {
        config.upsAdvConfigLowBatteryRunTime = value;
        return true;
    }
    return false;
}

bool eeMemClass::setBatteryLastReplaceDate(const char *value)
{
    return updateStringField(config.BatteryLastReplaceDate, sizeof(config.BatteryLastReplaceDate), value);
}

bool eeMemClass::setAuthTimeoutMax(uint16_t &value)
{
    if (value >= 60 && config.authTimeoutMax != value)
    {
        config.authTimeoutMax = value;
        return true;
    }
    return false;
}

bool eeMemClass::setGetCN(const char *value)
{
    return updateStringField(config.snmpGetCN, sizeof(config.snmpGetCN), value);
}

bool eeMemClass::setSetCN(const char *value)
{
    return updateStringField(config.snmpSetCN, sizeof(config.snmpSetCN), value);
}

bool eeMemClass::setTrapCN(const char *value)
{
    return updateStringField(config.snmpTrapCN, sizeof(config.snmpTrapCN), value);
}

bool eeMemClass::setSysContact(const char *value)
{
    return updateStringField(config.sysContact, sizeof(config.sysContact), value);
}

bool eeMemClass::setSysLocation(const char *value)
{
    return updateStringField(config.sysLocation, sizeof(config.sysLocation), value);
}
