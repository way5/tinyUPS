/*
#####################################################################################
# File: vica_bflow_rev900.cpp                                                       #
# File Created: Thursday, 8th June 2023 10:53:51 pm                                 #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 12:41:14 pm                                  #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "vica_bflow_rev900.h"

static rx_value_t WORD_ALIGNED_ATTR _rxBuffer[MONSPI_RX_BUFFER_LENGTH] = {0};
static spi_slave_interface_config_t spiSlaveConfig = {};
static spi_bus_config_t spiBusConfig = {};
static spi_slave_transaction_t spiTrans = {};

// Lock-free single-producer (ISR) / single-consumer (loopTask) ring buffer.
// Keeping decoding in task context avoids Flash-cache crashes and shared-struct races.
static constexpr uint8_t SPI_RING_SIZE = 32;
static DRAM_ATTR rx_value_t _spiRing[SPI_RING_SIZE] = {0};
static volatile uint8_t _spiRingHead = 0;
static volatile uint8_t _spiRingTail = 0;
// Tracks whether spiTrans is currently queued in ESP-IDF SPI slave DMA queue
// so timeouts never re-queue duplicate pointers to the same transaction struct.
static bool _spiTransQueued = false;

static const uint8_t _voltageAvgCounterMax = 20;
static const uint8_t _loadAvgCounterMax = 5;

static uint8_t _lastAddress = 0;
static uint16_t _inputVoltageTmp = 0;
static uint16_t _outputVoltageTmp = 0;
static uint16_t _inputVoltageAvgSum = 0;
static uint8_t _inputVoltageAvgCount = 1;
static uint16_t _outputVoltageAvgSum = 0;
static uint8_t _outputVoltageAvgCount = 1;
static uint16_t _loadAvgSum = 0;
static uint8_t _loadAvgCount = 1;
// event data buffers
static uint8_t _eventBufferCursor = 0;
static uint8_t _eventBatteryStatusChange[3] = {0};
static uint8_t _eventBatteryCapacityChange[3] = {0};
static uint8_t _eventOutputStatusChange[3] = {0};

/**
 * @brief Clear the DMA RX buffer
 */
inline static void IRAM_ATTR spiBufferClear()
{
    for (uint8_t i = 0; i < MONSPI_RX_BUFFER_LENGTH; i++)
    {
        _rxBuffer[i] = 0;
    }
}

/**
 * @brief Decode segment display digit code into decimal value
 */
inline static uint8_t lcdDigitToValue(uint8_t value)
{
    switch (value)
    {
        case 0b00000101: return 1;
        case 0b01011110: return 2;
        case 0b01001111: return 3;
        case 0b00100111: return 4;
        case 0b01101011: return 5;
        case 0b01111011: return 6;
        case 0b01000101: return 7;
        case 0b01111111: return 8;
        case 0b01101111: return 9;
        case 0b01111101:
        default:
            return 0;
    }
}

/**
 * @brief Decode a single 16-bit LCD controller SPI frame in task context
 */
static void processSPIFrame(rx_value_t word)
{
    uint8_t addr = static_cast<uint8_t>(word & 0xFF);
    uint8_t data = static_cast<uint8_t>(word >> 8);

    // Data reading consistency control (valid frame addresses are 160..170 sequentially)
    if (addr == 160 && _lastAddress != 0)
    {
        _lastAddress = 0;
        return;
    }
    else if (addr == 170)
    {
        _lastAddress = 0;
    }
    else if ((addr < 160 || addr > 170) || (addr != 160 && addr != (_lastAddress + 1)))
    {
        _lastAddress = 0;
        return;
    }
    else
    {
        _lastAddress = addr;
    }

    switch (addr)
    {
        // Input voltage 1st..3rd digits
        case 160:
            _inputVoltageTmp = lcdDigitToValue(data) * 100;
            break;
        case 161:
            _inputVoltageTmp += lcdDigitToValue(data) * 10;
            break;
        case 162:
            _inputVoltageTmp += lcdDigitToValue(data);
            if (_inputVoltageTmp >= UPS_RATED_LOW_INPUT_VOLTAGE_THRESHOLD)
            {
                _inputVoltageAvgSum += _inputVoltageTmp;
                monitorData.upsAdvInputLineVoltage = _inputVoltageAvgSum / _inputVoltageAvgCount;
                monitorData.upsHighPrecInputLineVoltage = monitorData.upsAdvInputLineVoltage * 10;
                _inputVoltageAvgCount++;
                if (_inputVoltageAvgCount > _voltageAvgCounterMax)
                {
                    _inputVoltageAvgCount = 2;
                    _inputVoltageAvgSum = monitorData.upsAdvInputLineVoltage;
                }
            }
            else if (_inputVoltageTmp == 0)
            {
                monitorData.upsAdvInputLineVoltage = 0;
                monitorData.upsHighPrecInputLineVoltage = 0;
            }
            break;

        // Output voltage 1st..3rd digits
        case 163:
            _outputVoltageTmp = lcdDigitToValue(data) * 100;
            break;
        case 164:
            _outputVoltageTmp += lcdDigitToValue(data) * 10;
            break;
        case 165:
            _outputVoltageTmp += lcdDigitToValue(data);
            if (_outputVoltageTmp >= 90)
            {
                _outputVoltageAvgSum += _outputVoltageTmp;
                monitorData.upsAdvOutputVoltage = _outputVoltageAvgSum / _outputVoltageAvgCount;
                monitorData.upsHighPrecOutputVoltage = monitorData.upsAdvOutputVoltage * 10;
                _outputVoltageAvgCount++;
                if (_outputVoltageAvgCount > _voltageAvgCounterMax)
                {
                    _outputVoltageAvgCount = 2;
                    _outputVoltageAvgSum = monitorData.upsAdvOutputVoltage;
                }
            }
            else if (_outputVoltageTmp == 0)
            {
                monitorData.upsAdvOutputVoltage = 0;
                monitorData.upsHighPrecOutputVoltage = 0;
            }
            break;

        // BATT MODE+FAULT icons + LOAD BAR + LOW BATT + UNDERLINE
        case 166:
        {
            uint8_t load = data & 0b00000111;
            uint8_t mode = data >> 3;
            monitorData.upsDiagBatteryStatus = 3;
            uint8_t instantLoad = 10;
            switch (load)
            {
                case 0b00000111: instantLoad = 100; break;
                case 0b00000110: instantLoad = 70; break;
                case 0b00000100: instantLoad = 40; break;
                default:
                case 0:          instantLoad = 10; break;
            }
            _loadAvgSum += instantLoad;
            monitorData.upsAdvOutputLoad = _loadAvgSum / _loadAvgCount;
            _loadAvgCount++;
            if (_loadAvgCount > _loadAvgCounterMax)
            {
                _loadAvgCount = 2;
                _loadAvgSum = monitorData.upsAdvOutputLoad;
            }

            switch (mode)
            {
                default:
                case 0b00001000: // normal operation
                    _eventOutputStatusChange[_eventBufferCursor] = 2;
                    _eventBatteryStatusChange[_eventBufferCursor] = 2;
                    break;
                case 0b00001001: // on battery
                    _eventOutputStatusChange[_eventBufferCursor] = 3;
                    _eventBatteryStatusChange[_eventBufferCursor] = 2;
                    break;
                case 0b00001011: // on battery + battery low
                    _eventOutputStatusChange[_eventBufferCursor] = 3;
                    _eventBatteryStatusChange[_eventBufferCursor] = 3;
                    break;
                case 0b00001101: // on battery + fault
                    _eventOutputStatusChange[_eventBufferCursor] = 3;
                    _eventBatteryStatusChange[_eventBufferCursor] = 4;
                    break;
                case 0b00001010: // battery low
                    _eventOutputStatusChange[_eventBufferCursor] = 2;
                    _eventBatteryStatusChange[_eventBufferCursor] = 3;
                    monitorData.upsDiagBatteryStatus = 7;
                    break;
                case 0b00001111: // immediate shutoff
                    _eventOutputStatusChange[_eventBufferCursor] = 3;
                    _eventBatteryStatusChange[_eventBufferCursor] = 4;
                    break;
            }

            if (_eventBufferCursor == 2)
            {
                if (_eventOutputStatusChange[0] == _eventOutputStatusChange[1] &&
                    _eventOutputStatusChange[1] == _eventOutputStatusChange[2] &&
                    monitorData.upsBasicOutputStatus != _eventOutputStatusChange[_eventBufferCursor])
                {
                    monitorData.upsBasicOutputStatus = _eventOutputStatusChange[_eventBufferCursor];
                    systemEvent.upsOutputStateChange = true;
                }
                if (_eventBatteryStatusChange[0] == _eventBatteryStatusChange[1] &&
                    _eventBatteryStatusChange[1] == _eventBatteryStatusChange[2] &&
                    monitorData.upsBasicBatteryStatus != _eventBatteryStatusChange[_eventBufferCursor])
                {
                    monitorData.upsBasicBatteryStatus = _eventBatteryStatusChange[_eventBufferCursor];
                    systemEvent.upsBatteryStatusChange = true;
                }
            }
        }
        break;

        // AC MODE+OVERLOAD icons + BATTERY BAR + UNDERLINE
        case 167:
        {
            uint8_t battery = data & 0b00000111;
            uint8_t mode = data >> 3;
            switch (battery)
            {
                case 0b00000111: _eventBatteryCapacityChange[_eventBufferCursor] = 100; break;
                case 0b00000110: _eventBatteryCapacityChange[_eventBufferCursor] = 70; break;
                case 0b00000100: _eventBatteryCapacityChange[_eventBufferCursor] = 40; break;
                default:
                case 0:          _eventBatteryCapacityChange[_eventBufferCursor] = 10; break;
            }
            switch (mode)
            {
                case 0b00001011: // AC mode
                    if (monitorData.upsBasicOutputStatus == 3)
                    {
                        _eventOutputStatusChange[_eventBufferCursor] = 4;
                    }
                    break;
                case 0b00001101:
                case 0b00001111: // overload
                    _eventOutputStatusChange[_eventBufferCursor] = 8;
                    break;
                default:
                case 0b00001001:
                    break;
            }

            if (_eventBufferCursor == 2)
            {
                if (_eventOutputStatusChange[0] == _eventOutputStatusChange[1] &&
                    _eventOutputStatusChange[1] == _eventOutputStatusChange[2] &&
                    monitorData.upsBasicOutputStatus != _eventOutputStatusChange[_eventBufferCursor])
                {
                    monitorData.upsBasicOutputStatus = _eventOutputStatusChange[_eventBufferCursor];
                    systemEvent.upsOutputStateChange = true;
                }
                if (_eventBatteryCapacityChange[0] == _eventBatteryCapacityChange[1] &&
                    _eventBatteryCapacityChange[1] == _eventBatteryCapacityChange[2] &&
                    monitorData.upsAdvBatteryCapacity != _eventBatteryCapacityChange[_eventBufferCursor])
                {
                    monitorData.upsAdvBatteryCapacity = _eventBatteryCapacityChange[_eventBufferCursor];
                    systemEvent.upsBatteryCapacityChange = true;
                }
            }
            _eventBufferCursor = (_eventBufferCursor + 1) % 3;
        }
        break;

        case 168:
        default:
            break;
    }
}

/**
 * @brief Driver initializer
 */
esp_err_t upsDriverInit()
{
    spiSlaveConfig.spics_io_num = PIN_MONITOR_SPICS;
    spiSlaveConfig.mode = MONSPI_SLAVE_MODE;
    spiSlaveConfig.post_setup_cb = upsSPISetupComplete;
    spiSlaveConfig.post_trans_cb = upsSPITransferComplete;
    spiSlaveConfig.queue_size = MONSPI_QUEUE_LENGTH;

    spiBusConfig.sclk_io_num = PIN_MONITOR_SPICLK;
    spiBusConfig.mosi_io_num = PIN_MONITOR_SPIMOSI;
    spiBusConfig.miso_io_num = -1;

    spiBufferClear();
    spiTrans.rx_buffer = _rxBuffer;
    spiTrans.tx_buffer = NULL;
    spiTrans.length = MONSPI_RX_BUFFER_LENGTH * 8;
    _spiTransQueued = false;
    return spi_slave_initialize(UPS_SPI_HOST, &spiBusConfig, &spiSlaveConfig, SPI_DMA_CH_AUTO);
}

/**
 * @brief Get the Current Battery Life Time value in seconds: t = (Ah * capacity%) / I_load * 0.80
 *        Applies an 0.80 inverter efficiency / Peukert derating factor.
 *
 * @param currentOutputLoad Load percentage (0..100)
 * @param currentCapacity Battery charge percentage (0..100)
 * @return uint32_t Estimated runtime in seconds
 */
uint32_t upsDriverGetCurrentBatteryLifeTime(uint8_t currentOutputLoad, uint8_t currentCapacity)
{
    // Enforce a 10% floor on load current (idle inverter draw) to prevent division by zero
    uint8_t effectiveLoad = (currentOutputLoad > 10) ? currentOutputLoad : 10;
    float remainingAh = static_cast<float>(BATTERY_RATED_CHARGE_CAPACITY_AH) * (static_cast<float>(currentCapacity) / 100.0f);
    float drawAmps = static_cast<float>(UPS_RATED_BATTERY_AMPS_MAX) * (static_cast<float>(effectiveLoad) / 100.0f);
    if (drawAmps <= 0.0f)
    {
        return 0;
    }
    float seconds = (remainingAh / drawAmps) * 3600.0f * 0.80f;
    return static_cast<uint32_t>(seconds);
}

/**
 * @brief ISR callback after SPI registers are armed (placed in IRAM via header declaration)
 */
void upsSPISetupComplete(spi_slave_transaction_t *trans)
{
    (void)trans;
}

/**
 * @brief ISR callback called after an SPI transaction finishes.
 *        Placed in IRAM (via header declaration) and kept minimal: only captures 16-bit word into lock-free ring.
 */
void upsSPITransferComplete(spi_slave_transaction_t *trans)
{
    if (trans->trans_len == 16 && trans->rx_buffer != nullptr)
    {
        rx_value_t word = *reinterpret_cast<rx_value_t *>(trans->rx_buffer);
        uint8_t nextHead = static_cast<uint8_t>((_spiRingHead + 1) % SPI_RING_SIZE);
        if (nextHead != _spiRingTail)
        {
            _spiRing[_spiRingHead] = word;
            _spiRingHead = nextHead;
        }
    }
    spiBufferClear();
}

/**
 * @brief Non-blocking SPI slave queue/result poll and task-context frame decoder.
 *        Uses spi_slave_queue_trans + spi_slave_get_trans_result so idle timeouts
 *        never push duplicate spiTrans pointers into the DMA queue.
 */
void upsDriverLoop()
{
    if (!_spiTransQueued)
    {
        if (spi_slave_queue_trans(UPS_SPI_HOST, &spiTrans, 0) == ESP_OK)
        {
            _spiTransQueued = true;
        }
    }

    if (_spiTransQueued)
    {
        spi_slave_transaction_t *retTrans = nullptr;
        if (spi_slave_get_trans_result(UPS_SPI_HOST, &retTrans, MONSPI_TICKS_TO_WAIT) == ESP_OK)
        {
            _spiTransQueued = false;
        }
    }

    while (_spiRingTail != _spiRingHead)
    {
        rx_value_t word = _spiRing[_spiRingTail];
        _spiRingTail = static_cast<uint8_t>((_spiRingTail + 1) % SPI_RING_SIZE);
        processSPIFrame(word);
    }
}

/**
 * @brief Destructor
 */
void upsDriverDeinit()
{
    _spiTransQueued = false;
    spi_slave_free(UPS_SPI_HOST);
}
