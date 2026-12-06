/*
#####################################################################################
# File: helpers.cpp                                                                 #
# Project: tinyUPS                                                                  #
# File Created: Sunday, 29th May 2022 2:02:52 am                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Saturday, 7th June 2025 9:49:08 pm                                 #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "helpers.h"
#include <cctype>
#include <cstdlib>
#include <cstring>

/**
 * @brief Converts floating point value to string
 *        and APPENDS it to the buffer (stack-allocated formatting to avoid heap fragmentation)
 *
 * @param val
 * @param buffer
 * @param prec
 */
void val2str(float val, char *buffer, uint8_t prec)
{
    if (buffer == nullptr)
        return;

    // Guard against NaN / Inf so JSON serializers never emit invalid numeric tokens
    if (!std::isfinite(val))
    {
        strcat(buffer, "0.00");
        return;
    }

    size_t blen = strlen(buffer);
    char b0[32] = {0};
    uint8_t cntr1 = 0;
    uint8_t negative = 0;

    if (val < 0.0f)
    {
        negative = 1;
        val = -val;
    }

    // Limit precision so the fractional part fits comfortably within uint32_t and b0
    if (prec > 6)
        prec = 6;

    float exp = powf(10.0f, prec);
    uint32_t int1 = static_cast<uint32_t>(val);
    uint32_t fract1 = static_cast<uint32_t>((val - static_cast<float>(int1)) * exp + 0.5f);

    // Handle rounding carry into the integer part (e.g., 1.999 rounded to 2 decimals)
    uint32_t expInt = static_cast<uint32_t>(exp + 0.5f);
    if (expInt > 0 && fract1 >= expInt)
    {
        int1 += 1;
        fract1 -= expInt;
    }

    // Build fractional digits in reverse order
    while (prec > 0 && cntr1 < sizeof(b0) - 2)
    {
        b0[cntr1++] = static_cast<char>((fract1 % 10) + '0');
        fract1 /= 10;
        prec--;
    }

    // Decimal point
    if (cntr1 < sizeof(b0) - 2)
    {
        b0[cntr1++] = '.';
    }

    // Integer part in reverse order
    if (int1 != 0)
    {
        while (int1 > 0 && cntr1 < sizeof(b0) - 2)
        {
            b0[cntr1++] = static_cast<char>((int1 % 10) + '0');
            int1 /= 10;
        }
    }
    else
    {
        b0[cntr1++] = '0';
    }

    if (negative && cntr1 < sizeof(b0) - 1)
    {
        b0[cntr1++] = '-';
    }

    // Reverse into destination buffer and ensure null termination
    while (cntr1 > 0)
    {
        buffer[blen++] = b0[--cntr1];
    }
    buffer[blen] = '\0';
}

/**
 * @brief Converts signed long to string and APPENDS it to buffer
 *        (stack-allocated to prevent heap fragmentation)
 *
 * @param val
 * @param buffer
 */
void val2str(long val, char *buffer)
{
    if (buffer == nullptr)
        return;

    size_t blen = strlen(buffer);
    if (val == 0)
    {
        // Append '0' at the end of existing content rather than overwriting buffer[0]
        buffer[blen++] = '0';
        buffer[blen] = '\0';
        return;
    }

    char b0[24] = {0};
    uint8_t cntr1 = 0;
    bool negative = (val < 0);
    // Use unsigned magnitude so LONG_MIN negates without signed overflow UB
    unsigned long uval = negative ? (0UL - static_cast<unsigned long>(val)) : static_cast<unsigned long>(val);

    while (uval > 0 && cntr1 < sizeof(b0) - 2)
    {
        b0[cntr1++] = static_cast<char>((uval % 10UL) + '0');
        uval /= 10UL;
    }

    if (negative)
    {
        b0[cntr1++] = '-';
    }

    while (cntr1 > 0)
    {
        buffer[blen++] = b0[--cntr1];
    }
    buffer[blen] = '\0';
}

/**
 * @brief Converts unsigned int to string and appends to buffer
 */
void val2str(unsigned int val, char *buffer)
{
    val2str(static_cast<unsigned long>(val), buffer);
}

/**
 * @brief Converts int to string and appends to buffer
 */
void val2str(int val, char *buffer)
{
    val2str(static_cast<long>(val), buffer);
}

/**
 * @brief Converts unsigned long to string and appends to buffer
 */
void val2str(unsigned long val, char *buffer)
{
    if (buffer == nullptr)
        return;

    size_t blen = strlen(buffer);
    if (val == 0)
    {
        buffer[blen++] = '0';
        buffer[blen] = '\0';
        return;
    }

    char b0[24] = {0};
    uint8_t cntr1 = 0;
    while (val > 0 && cntr1 < sizeof(b0) - 1)
    {
        b0[cntr1++] = static_cast<char>((val % 10UL) + '0');
        val /= 10UL;
    }
    while (cntr1 > 0)
    {
        buffer[blen++] = b0[--cntr1];
    }
    buffer[blen] = '\0';
}

/**
 * @brief Converts char array into signed long (NOT FOR FLOATs)
 *
 * @param buffer
 * @param val
 */
void str2val(char *buffer, long *val)
{
    if (buffer == nullptr || val == nullptr)
        return;
    *val = strtol(buffer, nullptr, 10);
}

/**
 * @brief Converts char array into unsigned long without strict-aliasing UB
 */
void str2val(char *buffer, unsigned long *val)
{
    if (buffer == nullptr || val == nullptr)
        return;
    *val = strtoul(buffer, nullptr, 10);
}

/**
 * @brief Converts char array into int without strict-aliasing UB
 */
void str2val(char *buffer, int *val)
{
    if (buffer == nullptr || val == nullptr)
        return;
    *val = static_cast<int>(strtol(buffer, nullptr, 10));
}

/**
 * @brief Converts char array into unsigned int without strict-aliasing UB
 */
void str2val(char *buffer, unsigned int *val)
{
    if (buffer == nullptr || val == nullptr)
        return;
    *val = static_cast<unsigned int>(strtoul(buffer, nullptr, 10));
}

/**
 * @brief Helper for date conversion functions; validates 6-digit mmddyy input
 *
 * @param str
 * @param d
 * @param m
 * @param y
 * @return true if valid 6-digit string
 */
static inline bool _helper_str2dt(const char *str, char *d, char *m, char *y)
{
    if (str == nullptr || strlen(str) < 6)
    {
        strcpy(m, "01");
        strcpy(d, "01");
        strcpy(y, "20");
        return false;
    }
    m[0] = str[0];
    m[1] = str[1];
    m[2] = '\0';
    d[0] = str[2];
    d[1] = str[3];
    d[2] = '\0';
    y[0] = str[4];
    y[1] = str[5];
    y[2] = '\0';
    return true;
}

/**
 * @brief Converts stringified date to formatted string human readable
 *       ex: 010220 (mmddyy) -> 2020-01-02
 *
 * @param str
 * @param buffer (must be at least 11 bytes)
 */
void str2dt(const char *str, char *buffer)
{
    char y[3] = "";
    char m[3] = "";
    char d[3] = "";
    _helper_str2dt(str, d, m, y);
    snprintf(buffer, 11, "20%s-%s-%s", y, m, d);
}

/**
 * @brief Converts stringified date to SNMP format
 *       ex: 010220 (mmddyy) -> 01/02/20
 *
 * @param str
 * @param buffer (must be at least 9 bytes)
 */
void str2snmpdt(const char *str, char *buffer)
{
    char y[3] = "";
    char m[3] = "";
    char d[3] = "";
    _helper_str2dt(str, d, m, y);
    snprintf(buffer, 9, "%s/%s/%s", m, d, y);
}

/**
 * @brief Converts formatted date string to format mmddyy
 *       ex: 2020-01-02 -> 010220 (mmddyy)
 *
 * @param dt
 * @param buffer (must be at least 7 bytes)
 */
void dt2str(const char *dt, char *buffer)
{
    if (dt == nullptr || buffer == nullptr || strlen(dt) < 10)
        return;

    // Validate expected YYYY-MM-DD digit positions before extracting
    if (!std::isdigit(static_cast<unsigned char>(dt[2])) ||
        !std::isdigit(static_cast<unsigned char>(dt[3])) ||
        !std::isdigit(static_cast<unsigned char>(dt[5])) ||
        !std::isdigit(static_cast<unsigned char>(dt[6])) ||
        !std::isdigit(static_cast<unsigned char>(dt[8])) ||
        !std::isdigit(static_cast<unsigned char>(dt[9])))
    {
        return;
    }

    char y[3] = {dt[2], dt[3], '\0'};
    char m[3] = {dt[5], dt[6], '\0'};
    char d[3] = {dt[8], dt[9], '\0'};
    snprintf(buffer, 7, "%s%s%s", m, d, y);
}
