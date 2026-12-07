/*
#####################################################################################
# File: flog.h                                                                      #
# Project: tinyUPS                                                                  #
# File Created: Monday, 6th June 2022 7:24:45 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Thursday, 7th September 2023 5:47:49 pm                            #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#ifndef FLOGCLASS_H
#define FLOGCLASS_H

#include <type_traits>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/queue.h>
#include "helpers.h"
#include "ntpc.h"
#include "eemem.h"
#include "FS.h"
#include <LittleFS.h>

const char CHAR_SPRT[] = ": ";
const char CHAR_NL[] = "\n";

// Fixed-size entry used by the deferred non-blocking log queue so async tasks
// (AsyncTCP, WiFi sys_evt) never touch LittleFS or block on mutex/flash writes.
struct log_queue_item_t
{
    char msg[192];
};

class fLogClass
{
public:
    fLogClass(const char *name, size_t size_max = 8192) : _path(name), _smax(size_max) {};
    ~fLogClass() {};

    size_t touch();
    // Direct synchronous log writes (serialized by FreeRTOS mutex; call from loopTask)
    size_t put(const char *str, ...);
    size_t putts(const char *str, ...);

    // Non-blocking enqueue for async contexts (AsyncTCP, WiFi events); drained in loop()
    void enqueue(const char *str, ...);
    void enqueuets(const char *str, ...);
    void flushQueue();

    /**
     * @brief Writes a line with [(timestamp-offset);digit[\n]] pair or just a [val;[\n]]
     *
     * @tparam T
     * @param val       data to store in log
     * @param timestamp if true (default) adding the timestamp
     * @param nl        adding a new line
     */
    template <typename T>
    void putdts(T &val, bool timestamp = true, bool nl = true)
    {
        if (_smax == 0)
            return;

        // Format entirely on the stack to eliminate heap fragmentation and double writes
        char line[96] = {0};
        size_t pos = 0;

        if (timestamp)
        {
            ntp.timestampToString(line);
            pos = strlen(line);
            if (pos < sizeof(line) - 2)
            {
                line[pos++] = ';';
                line[pos] = '\0';
            }
        }

        const char *valFmt = (std::is_same<T, float>::value || std::is_same<T, double>::value)
                                 ? (nl ? "%.2f\n" : "%.2f;")
                                 : (nl ? "%d\n" : "%d;");
        snprintf(line + pos, sizeof(line) - pos, valFmt, val);
        write(line);
    }

    // Returns log file path
    const char *getName()
    {
        return _path;
    }

protected:
    File _f;
    const char *_path;
    size_t _smax = 0;
    SemaphoreHandle_t _mutex = nullptr;
    QueueHandle_t _queue = nullptr;

    bool ensurePrimitives();
    size_t open();
    void close();
    bool logRotate(size_t &fs);
    size_t write(const char *str);
};

extern fLogClass logsys;

#endif // FLOGCLASS_H
