/*
#####################################################################################
# File: flog.cpp                                                                    #
# Project: tinyUPS                                                                  #
# File Created: Monday, 6th June 2022 7:24:45 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 1:03:45 pm                                   #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "flog.h"
#include <cstdarg>
#include <cstring>

static constexpr UBaseType_t FLOG_QUEUE_DEPTH = 16;

/**
 * @brief Lazily creates FreeRTOS synchronization primitives.
 *        Lazy creation avoids static initialization ordering issues before FreeRTOS starts.
 */
bool fLogClass::ensurePrimitives()
{
    if (_mutex == nullptr)
    {
        _mutex = xSemaphoreCreateMutex();
    }
    if (_queue == nullptr)
    {
        _queue = xQueueCreate(FLOG_QUEUE_DEPTH, sizeof(log_queue_item_t));
    }
    return (_mutex != nullptr);
}

/**
 * @brief Should run (optionally) just after the FS has been initialized
 *        in order to assure the file exists at all times.
 *
 * @return size_t
 */
size_t fLogClass::touch()
{
    if (_smax == 0 || !systemEvent.isActiveFilesystem)
        return 0;

    ensurePrimitives();
    if (_mutex != nullptr && xSemaphoreTake(_mutex, pdMS_TO_TICKS(500)) != pdTRUE)
        return 0;

    size_t _fs = this->open();
    this->close();

    if (_mutex != nullptr)
        xSemaphoreGive(_mutex);
    return _fs;
}

/**
 * @brief Format and write a plain log line synchronously (stack-buffered)
 */
size_t fLogClass::put(const char *str, ...)
{
    if (_smax == 0 || !systemEvent.isActiveFilesystem || str == nullptr)
        return 0;

    char b[256] = {0};
    va_list args;
    va_start(args, str);
    // Reserve 2 bytes so '\n' + '\0' can never overflow b
    int n = vsnprintf(b, sizeof(b) - 2, str, args);
    va_end(args);

    if (n < 0)
        return 0;
    size_t len = (static_cast<size_t>(n) >= sizeof(b) - 2) ? (sizeof(b) - 2) : static_cast<size_t>(n);
    b[len++] = '\n';
    b[len] = '\0';

    return this->write(b);
}

/**
 * @brief Format timestamp + message into a single stack buffer and write atomically
 */
size_t fLogClass::putts(const char *str, ...)
{
    if (_smax == 0 || !systemEvent.isActiveFilesystem || str == nullptr)
        return 0;

    char b[256] = {0};
    ntp.getDatetime(b);
    size_t pos = strlen(b);
    if (pos + 2 < sizeof(b))
    {
        strcpy(b + pos, CHAR_SPRT);
        pos += strlen(CHAR_SPRT);
    }

    if (pos + 2 < sizeof(b))
    {
        va_list args;
        va_start(args, str);
        int n = vsnprintf(b + pos, sizeof(b) - pos - 2, str, args);
        va_end(args);
        if (n > 0)
        {
            size_t added = static_cast<size_t>(n);
            size_t maxAdded = sizeof(b) - pos - 2;
            pos += (added >= maxAdded) ? maxAdded : added;
        }
    }

    b[pos++] = '\n';
    b[pos] = '\0';
    return this->write(b);
}

/**
 * @brief Non-blocking enqueue (without timestamp) safe for AsyncTCP / WiFi callbacks
 */
void fLogClass::enqueue(const char *str, ...)
{
    if (_smax == 0 || str == nullptr)
        return;
    ensurePrimitives();
    if (_queue == nullptr)
        return;

    log_queue_item_t item;
    va_list args;
    va_start(args, str);
    int n = vsnprintf(item.msg, sizeof(item.msg) - 2, str, args);
    va_end(args);
    if (n < 0)
        return;

    size_t len = (static_cast<size_t>(n) >= sizeof(item.msg) - 2) ? (sizeof(item.msg) - 2) : static_cast<size_t>(n);
    item.msg[len++] = '\n';
    item.msg[len] = '\0';

    // Non-blocking send: drop silently if queue is full rather than stalling async tasks
    xQueueSend(_queue, &item, 0);
}

/**
 * @brief Non-blocking timestamped enqueue safe for AsyncTCP / WiFi callbacks
 */
void fLogClass::enqueuets(const char *str, ...)
{
    if (_smax == 0 || str == nullptr)
        return;
    ensurePrimitives();
    if (_queue == nullptr)
        return;

    log_queue_item_t item;
    ntp.getDatetime(item.msg);
    size_t pos = strlen(item.msg);
    if (pos + 2 < sizeof(item.msg))
    {
        strcpy(item.msg + pos, CHAR_SPRT);
        pos += strlen(CHAR_SPRT);
    }
    if (pos + 2 < sizeof(item.msg))
    {
        va_list args;
        va_start(args, str);
        int n = vsnprintf(item.msg + pos, sizeof(item.msg) - pos - 2, str, args);
        va_end(args);
        if (n > 0)
        {
            size_t added = static_cast<size_t>(n);
            size_t maxAdded = sizeof(item.msg) - pos - 2;
            pos += (added >= maxAdded) ? maxAdded : added;
        }
    }
    item.msg[pos++] = '\n';
    item.msg[pos] = '\0';

    xQueueSend(_queue, &item, 0);
}

/**
 * @brief Drains queued async log entries into LittleFS; called from loopTask
 */
void fLogClass::flushQueue()
{
    if (_queue == nullptr || !systemEvent.isActiveFilesystem || systemEvent.updateInProgress)
        return;

    log_queue_item_t item;
    while (xQueueReceive(_queue, &item, 0) == pdTRUE)
    {
        this->write(item.msg);
    }
}

/**
 * @brief Rotate log file when size exceeds _smax (caller holds _mutex)
 *
 * @param fs
 * @return true if rotation occurred
 */
bool fLogClass::logRotate(size_t &fs)
{
    fs = this->open();
    if (!_f)
        return false;

    if (fs >= _smax)
    {
        // Stack buffer large enough for any log path + ".0"
        char bkp_path[64] = {0};
        snprintf(bkp_path, sizeof(bkp_path), "%s.0", _path);
        this->close();

        if (LittleFS.exists(bkp_path))
        {
            LittleFS.remove(bkp_path);
        }
        LittleFS.rename(_path, bkp_path);
        fs = this->open();
        return true;
    }
    return false;
}

/**
 * @brief Writes string into file(_path) under FreeRTOS mutex protection
 *        No blocking delay() so loopTask / AsyncTCP never stall.
 *
 * @param str
 * @return size_t bytes written
 */
size_t fLogClass::write(const char *str)
{
    if (_smax == 0 || !systemEvent.isActiveFilesystem || systemEvent.updateInProgress || str == nullptr)
        return 0;

    ensurePrimitives();
    if (_mutex != nullptr && xSemaphoreTake(_mutex, pdMS_TO_TICKS(500)) != pdTRUE)
        return 0;

    size_t fs = 0;
    if (logRotate(fs) && this != &logsys)
    {
        // Use non-blocking timestamped enqueue to avoid mutex nesting or recursion into logsys
        logsys.enqueuets("(i) logrotate: %s", this->_path);
    }

    if (_f)
    {
        fs = _f.print(str);
#if DEBUG == 1
        __DF("puts to %s: %d chars\n", _path, fs);
#endif
        close();
    }

    if (_mutex != nullptr)
        xSemaphoreGive(_mutex);
    return fs;
}

/**
 * @brief Opening log in append mode
 *
 * @return size_t current file size
 */
size_t fLogClass::open()
{
    _f = LittleFS.open(_path, FILE_APPEND);
    if (!_f)
        return 0;
    return _f.size();
}

/**
 * @brief Closing log
 */
void fLogClass::close()
{
    if (_f)
        _f.close();
}
