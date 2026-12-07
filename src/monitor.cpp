/*
#####################################################################################
# File: monitor.cpp                                                                 #
# Project: tinyUPS                                                                  #
# File Created: Thursday, 19th May 2022 3:13:05 am                                  #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 6th December 2026 12:40:45 am                              #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "monitor.h"
#include <cmath>

/**
 * @brief Construct a new MonitorClass object
 */
MonitorClass::MonitorClass()
{
    pinMode(PIN_MONITOR_FANCTL, OUTPUT);
    digitalWrite(PIN_MONITOR_FANCTL, LOW);
    pinMode(PIN_MONITOR_INFREQ, INPUT);
    pinMode(PIN_MONITOR_OUTFREQ, INPUT);
    // onboard led power/activity indicator
    pinMode(15, OUTPUT);
    digitalWrite(15, HIGH);
}

/**
 * @brief Destroy the MonitorClass object
 */
MonitorClass::~MonitorClass()
{
    upsDriverDeinit();
}

/**
 * @brief Setup ADC attenuation and initialize UPS SPI slave driver
 */
status_t MonitorClass::init()
{
    esp_err_t e = ESP_OK;
    analogSetAttenuation(ADC_6db);

    // init UPS driver
    e = upsDriverInit();
    if (e != ESP_OK)
    {
#ifdef DEBUG
        __DF("(!!) SPI init failed [%d]\n", e);
#endif
        logsys.putts("(!!) SPI init failed [%d]", e);
        return ERR;
    }
    systemEvent.isActiveMonitor = true;

    return OKAY;
}

/**
 * @brief Periodic hardware monitor called from main loop().
 *        Samples temperatures every 60 sec, logs every 5th minute,
 *        controls cooling fan hysteresis, and dispatches UPS state change events.
 */
void MonitorClass::loop()
{
    if (this->_last_update == 0 || (millis() - this->_last_update >= 60000UL))
    {
        float sysTemp = temperatureRead();
        if (std::isfinite(sysTemp))
        {
            monitorData.upsAdvSystemTemperature = sysTemp;
        }

        float adcVal = readADCmV();
        float batTemp = mVtoCelsius(adcVal);
        if (std::isfinite(batTemp))
        {
            monitorData.upsAdvBatteryTemperature = batTemp;
        }

        // Write temperature sample every 5th minute in a single LittleFS write
        if (_update_cntr >= 5)
        {
            char ts[24] = {0};
            ntp.timestampToString(ts);
            logTempMon.put("%s;%.2f;%.2f",
                           ts,
                           monitorData.upsAdvSystemTemperature,
                           monitorData.upsAdvBatteryTemperature);
            _update_cntr = 0;
        }
#if DEBUG == 4
        __DF("(i) sys: %.2f°C, bat: %.2f°C\n", monitorData.upsAdvSystemTemperature, monitorData.upsAdvBatteryTemperature);
#endif
        // Fan hysteresis control (turns ON at UT, OFF only when both sensors drop below LT)
        if (monitorData.upsAdvBatteryTemperature >= config.batteryTempUT)
        {
            if (!_fan_on)
            {
                coolingSwitchOn();
                logsys.putts("(i) battery: %.2f°C, cooler: ON", monitorData.upsAdvBatteryTemperature);
            }
        }
        else if (monitorData.upsAdvSystemTemperature >= config.deviceTempUT)
        {
            if (!_fan_on)
            {
                coolingSwitchOn();
                logsys.putts("(i) system: %.2f°C, cooler: ON", monitorData.upsAdvSystemTemperature);
            }
        }
        else if (_fan_on)
        {
            if (monitorData.upsAdvBatteryTemperature <= config.batteryTempLT &&
                monitorData.upsAdvSystemTemperature <= config.deviceTempLT)
            {
                coolingSwitchOff();
                logsys.putts("(i) battery: %.2f°C, system: %.2f°C, cooler: OFF",
                             monitorData.upsAdvBatteryTemperature, monitorData.upsAdvSystemTemperature);
            }
        }

        this->_last_update = millis();
        _update_cntr++;
    }

    // Poll SPI slave driver and decode queued frames in task context
    upsDriverLoop();

    // Persist UPS status transitions to system and telemetry logs
    if (systemEvent.upsBatteryCapacityChange)
    {
        const char *capFmt = (monitorData.upsAdvBatteryCapacity <= 20)
                                 ? "(!) battery capacity: %d%%"
                                 : "(i) battery capacity: %d%%";
        logsys.putts(capFmt, monitorData.upsAdvBatteryCapacity);
#ifdef DEBUG
        __DF("(i) battery capacity: %d%%\n", monitorData.upsAdvBatteryCapacity);
#endif
        systemEvent.upsBatteryCapacityChange = false;
    }
    if (systemEvent.upsBatteryStatusChange)
    {
        const char *batSev = (monitorData.upsBasicBatteryStatus == 4)
                                 ? "(!!)"
                                 : (monitorData.upsBasicBatteryStatus == 3 ? "(!)" : "(i)");
        logsys.putts("%s battery status: %s (%d)",
                     batSev,
                     upsBatteryStatusCodeToString(monitorData.upsBasicBatteryStatus).c_str(),
                     monitorData.upsBasicBatteryStatus);
#ifdef DEBUG
        __DF("%s battery status: %s (%d)\n",
             batSev,
             upsBatteryStatusCodeToString(monitorData.upsBasicBatteryStatus).c_str(),
             monitorData.upsBasicBatteryStatus);
#endif
        char ts[24] = {0};
        ntp.timestampToString(ts);
        logDataMon.put("%s;%u;1", ts, static_cast<unsigned int>(monitorData.upsBasicBatteryStatus));
        systemEvent.upsBatteryStatusChange = false;
    }
    if (systemEvent.upsOutputStateChange)
    {
        uint8_t st = monitorData.upsBasicOutputStatus;
        const char *outSev = (st == 7 || st == 10)
                                 ? "(!!)"
                                 : ((st == 2 || st == 13) ? "(i)" : "(!)");
        logsys.putts("%s power status: %s (%d)",
                     outSev,
                     upsOutputStatusCodeToString(monitorData.upsBasicOutputStatus).c_str(),
                     monitorData.upsBasicOutputStatus);
#ifdef DEBUG
        __DF("%s power status: %s (%d)\n",
             outSev,
             upsOutputStatusCodeToString(monitorData.upsBasicOutputStatus).c_str(),
             monitorData.upsBasicOutputStatus);
#endif
        char ts[24] = {0};
        ntp.timestampToString(ts);
        logDataMon.put("%s;%u;0", ts, static_cast<unsigned int>(monitorData.upsBasicOutputStatus));
        systemEvent.upsOutputStateChange = false;
    }
}

void MonitorClass::coolingSwitchOn()
{
    digitalWrite(PIN_MONITOR_FANCTL, HIGH);
    this->_fan_on = true;
}

void MonitorClass::coolingSwitchOff()
{
    digitalWrite(PIN_MONITOR_FANCTL, LOW);
    this->_fan_on = false;
}

/**
 * @brief Read analog thermistor pin with 16-sample oversampling (~3.2ms total)
 *        instead of multi-hundred-ms delay() so loopTask / SNMP / SPI stay responsive.
 *
 * @return float Averaged voltage in millivolts
 */
float MonitorClass::readADCmV()
{
    constexpr uint8_t samples = 16;
    uint32_t sum = 0;
    for (uint8_t i = 0; i < samples; i++)
    {
        sum += analogReadMilliVolts(PIN_MONITOR_ADC_TEMP_SENSOR);
        delayMicroseconds(200);
    }
    return static_cast<float>(sum) / static_cast<float>(samples);
}

float MonitorClass::getSysTemp()
{
    return monitorData.upsAdvSystemTemperature;
}

float MonitorClass::getBatTemp()
{
    return monitorData.upsAdvBatteryTemperature;
}

/**
 * @brief Converts millivolts to Celsius using Steinhart-Hart thermistor formula
 *
 * @param mv
 * @param td optional diagnostic output struct
 * @return float
 */
float MonitorClass::mVtoCelsius(float &mv, analog_thermistor_data_t *td)
{
    // Guard against shorted (mv <= 1mV) or open/missing NTC probe (mv >= _vin - 1mV)
    // to prevent division by zero or NaN in log(), which would break JSON serialization.
    if (!std::isfinite(mv) || mv <= 1.0f || mv >= static_cast<float>(_vin) - 1.0f)
    {
        if (!_batSensorFault)
        {
            _batSensorFault = true;
            logsys.putts("(!) battery temp sensor fault (%.0fmV)", std::isfinite(mv) ? mv : -1.0f);
        }
        if (td != nullptr)
        {
            td->Rth = 0.0f;
            td->temp = 0.0f;
        }
        return 0.0f;
    }

    float Rth = (static_cast<float>(_r1) * mv) / (static_cast<float>(_vin) - mv);
    float tmp = getTempCelsius(Rth);
    if (!std::isfinite(tmp))
    {
        tmp = 0.0f;
    }
    else if (_batSensorFault)
    {
        _batSensorFault = false;
        logsys.putts("(i) battery temp sensor recovered (%.2f°C)", tmp);
    }

    if (td != nullptr)
    {
        td->Rth = Rth;
        td->temp = tmp;
    }
    return tmp;
}
