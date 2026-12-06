/*
#####################################################################################
# File: updater.cpp                                                                 #
# File Created: Monday, 8th January 2024 11:05:01 pm                                #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 1:23:44 am                                   #
# Modified By: Sergey Ko                                                            #
# License: CC-BY-NC-4.0 (https://creativecommons.org/licenses/by-nc/4.0/legalcode)  #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "updater.h"
#include <cstring>

static __attribute__((aligned(4))) uint8_t *upFsBuffer = nullptr;
static const esp_partition_t *upFsPartn = nullptr;
static size_t upFsBufferCursor = 0;
// Filesystem standard header offset (4 KB FATFS wear-leveling sector)
static constexpr size_t UP_FS_INITIAL_OFFSET = 0x1000;
static size_t upFsOffset = UP_FS_INITIAL_OFFSET;
static esp_err_t upFsErr = ESP_OK;

/**
 * @brief Free updater scratch buffer and reset partition streaming state
 */
void updaterReset()
{
    if (upFsBuffer != nullptr)
    {
        free(upFsBuffer);
        upFsBuffer = nullptr;
    }
    upFsPartn = nullptr;
    upFsBufferCursor = 0;
    upFsOffset = UP_FS_INITIAL_OFFSET;
    upFsErr = ESP_OK;
}

/**
 * @brief Prepare 4 KB sector buffer and locate FAT data partition
 */
bool updaterGetReady()
{
    updaterReset();

    upFsBuffer = reinterpret_cast<uint8_t *>(malloc(SPI_FLASH_SEC_SIZE));
    if (upFsBuffer == nullptr)
    {
        upFsErr = ESP_ERR_NO_MEM;
        return false;
    }
    memset(upFsBuffer, 0xFF, SPI_FLASH_SEC_SIZE);

    upFsPartn = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_FAT, NULL);
    if (!upFsPartn)
    {
        updaterReset();
        upFsErr = ESP_ERR_NOT_FOUND;
        return false;
    }
    return true;
}

/**
 * @brief Buffer incoming upload chunks and flush 4 KB sectors to FAT partition.
 *        When final == true, pads any trailing partial sector with 0xFF and flushes it
 *        so the end of filesystem.bin is never dropped and flash erases stay 4 KB-aligned.
 *
 * @param data
 * @param len
 * @param final
 * @return true if no error
 */
bool updaterWriteData(uint8_t *data, size_t len, bool final)
{
    if (upFsBuffer == nullptr || upFsPartn == nullptr)
    {
        upFsErr = ESP_ERR_INVALID_STATE;
        return false;
    }

    size_t remLen = len;
    while (remLen > 0 && (upFsBufferCursor + remLen) >= SPI_FLASH_SEC_SIZE)
    {
        size_t remData = (SPI_FLASH_SEC_SIZE - upFsBufferCursor);
        memcpy(upFsBuffer + upFsBufferCursor, data + (len - remLen), remData);
        if (!_updaterWritePartition(SPI_FLASH_SEC_SIZE))
        {
            return false;
        }
        remLen -= remData;
    }

    if (remLen > 0)
    {
        memcpy(upFsBuffer + upFsBufferCursor, data + (len - remLen), remLen);
        upFsBufferCursor += remLen;
    }

    // Flush final partial sector padded with erased-flash 0xFF bytes
    if (final && upFsBufferCursor > 0)
    {
        memset(upFsBuffer + upFsBufferCursor, 0xFF, SPI_FLASH_SEC_SIZE - upFsBufferCursor);
        if (!_updaterWritePartition(SPI_FLASH_SEC_SIZE))
        {
            return false;
        }
    }

    return true;
}

/**
 * @brief Erase and program one 4 KB sector to the FAT partition
 *
 * @param len Sector-aligned byte count
 * @return true on ESP_OK
 */
bool _updaterWritePartition(size_t len)
{
    if (upFsPartn == nullptr || upFsBuffer == nullptr)
    {
        upFsErr = ESP_ERR_INVALID_STATE;
        return false;
    }
    // Prevent writing beyond partition bounds
    if (upFsOffset + len > upFsPartn->size)
    {
        upFsErr = ESP_ERR_INVALID_SIZE;
        return false;
    }

    upFsErr = esp_partition_erase_range(upFsPartn, upFsOffset, len);
    if (upFsErr != ESP_OK)
    {
        __DF("(!) partition erase error [%d] at offset [%u] length [%u]\n", upFsErr, upFsOffset, len);
        return false;
    }

    upFsErr = esp_partition_write(upFsPartn, upFsOffset, upFsBuffer, len);
    if (upFsErr != ESP_OK)
    {
        __DF("(!) partition write error [%d] at offset [%u] length [%u]\n", upFsErr, upFsOffset, len);
        return false;
    }

    upFsBufferCursor = 0;
    upFsOffset += len;
    return true;
}

bool updaterInProgress()
{
    return (upFsPartn != nullptr);
}

esp_err_t updaterLastError()
{
    return upFsErr;
}

bool updaterHasErrors()
{
    return (upFsErr != ESP_OK);
}
