/*
#####################################################################################
# File: m52a102.h                                                                   #
# File Created: Friday, 23rd June 2023 7:02:42 pm                                   #
# Author: Sergey Ko                                                                 #
# Last Modified: Monday, 8th January 2024 7:21:11 pm                                #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                        #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#ifdef THERMISTOR_MF52A102

#include <WiFi.h>
#include <cmath>

const uint16_t _Rth = 985;
const uint16_t _thBeta = 3100;
const uint16_t _thTo = 25;

/**
 * @brief Get the Temperature in Celsius using the Steinhart-Hart Beta equation
 *
 * @param Rth Thermistor resistance in Ohms
 * @return float Temperature in Celsius (0.0f if resistance reading is invalid)
 */
float getTempCelsius(float &Rth)
{
    // Guard against non-positive resistance (shorted/disconnected probe) before log()
    if (!std::isfinite(Rth) || Rth <= 0.0f)
    {
        return 0.0f;
    }

    float tmp = (1.0f / _thBeta);
    tmp *= logf(Rth / _Rth);
    tmp += (1.0f / (_thTo + 273.15f));
    if (tmp == 0.0f)
    {
        return 0.0f;
    }
    tmp = 1.0f / tmp;
    tmp -= 273.15f;

    return std::isfinite(tmp) ? tmp : 0.0f;
}

/**
 * @brief Get the Temperature in Fahrenheit
 *
 * @param Rth
 * @return float
 */
float getTempFarenheit(float &Rth)
{
    return (getTempCelsius(Rth) * 9.0f / 5.0f) + 32.0f;
}

#endif // THERMISTOR_MF52A102
