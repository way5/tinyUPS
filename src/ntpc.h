/*
#####################################################################################
# File: ntpc.h                                                                      #
# Project: tinyUPS                                                                  #
# File Created: Monday, 6th June 2022 9:34:33 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 1:24:26 am                                   #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#ifndef NTPCCLASS_H
#define NTPCCLASS_H

#include <sys/time.h>
#include "helpers.h"
#include "esp_sntp.h"

const char formatDatetime[] = "%d %b,%Y %T";
const uint32_t _sec_in_year = 31556952;
const uint32_t _sec_in_day = 86400;

class NTPClientClass
{
public:
    tm getTS();
    time_t getEpoch();
    status_t loop();
    void getDatetime(char *b, const char *format = nullptr, size_t maxLen = 64);
    // returns uptime in hundreds of second
    unsigned long uptimeSNMP();
    void uptimeHR(char *buffer, size_t maxLen = 68);
    unsigned long uptimeSeconds();
    void timestampToString(char *buffer);
    unsigned long getTimestamp();
    status_t forceUpdate();
    // Triggers an asynchronous NTP sync on the next loop() tick (safe from AsyncTCP)
    void requestSync() { _syncRequested = true; }
    bool isSynced() const { return _startTime != 0; }

protected:
    // Use unsigned long matching millis() to survive 49.7-day wraparound cleanly
    unsigned long _last_update = 0;
    bool _hasSyncedOnce = false;
    volatile bool _syncRequested = false;
    time_t _startTime = 0;
};

extern NTPClientClass ntp;

#endif // NTPCCLASS_H
