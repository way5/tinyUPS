<h1>

`tinyUPS` a tiny toolkit for your UPS

</h1>

<p align="center" style="text-align:center">
<img src="./doc/wp.jpg" width="100%">
</p>

<p align="center" style="text-align:center">

![Dynamic JSON Badge](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fway5%2FtinyUPS%2Fdev%2Fconfigure.json&query=%24.version&logo=cplusplus&logoColor=white&label=Firmware%20version%3A&color=purple)
&nbsp;&nbsp;&nbsp;![UI version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fway5%2FtinyUPS%2Fdev%2Fpackage.json&query=%24.version&logo=html5&logoColor=white&style=flat&label=UI%20version%3A&color=red)&nbsp;&nbsp;&nbsp;![Static Badge](https://img.shields.io/badge/License%3A-GPL--3.0-orange?style=flat&logo=gnu&logoColor=white)

</p>

## **+ DESCRIPTION**<a id="description"></a>

**tinyUPS** extends the functionality of an Uninterruptible Power Supply (UPS) or power inverter with an onboard SNMP agent, active cooling control, telemetry logging, and a responsive Web Control Panel (CP). It is built for continuous 24/7 operation on ESP32-S2 with hardware Task Watchdog supervision, non-blocking LittleFS logging, and an ultra-lightweight zero-dependency Web UI. If you decide to modify your own UPS, you do so at your own risk.

<table cellpadding="0" cellspacing="0" width="100%">
<tr style="border-bottom: 1px solid;">
<td width="50px" style="text-align:center; padding-top:20px;">

![WARNING](https://friconix.com/png/fi-ensuxt-warning-solid.png)

</td>
<td>

This project requires advanced skills in electronics. It's not a plug-n-play device. ;)

</td>
</tr>
<tr>
<td style="text-align:center; padding-top:20px;">

![WARNING](https://friconix.com/png/fi-hnsdxt-plug-alt.png)

</td>
<td>

**Follow the standard precautions! Uninterruptible Power Supply (UPS) is a potentially dangerous device as it contains electric parts under high voltage.**

</td>
</tr>
</table>

## **+ TABLE OF CONTENTS**

+ [**+ DESCRIPTION**](#-description)
+ [**+ TABLE OF CONTENTS**](#-table-of-contents)
+ [**+ TOOLKIT**](#-toolkit)
  + [- CONTROLLER](#--controller)
  + [- PCB](#--pcb)
  + [- Web UI](#--web-ui)
+ [**+ BUILD**](#-build)
  + [- CONFIGURATION](#--configuration)
  + [- WiFi CONNECTION STRATEGIES](#--wifi-connection-strategies)
+ [**+ SETUP**](#-setup)
+ [**+ CONTROL PANEL**](#-control-panel)
+ [**+ DEVELOPMENT**](#-development)
  + [- DRIVERS](#--drivers)
  + [- DEBUG](#--debug)
+ [**+ PHOTOS**](#-photos)
+ [**+ EXTERNAL RESOURCES**](#-external-resources)


## **+ TOOLKIT**<a id="toolkit"></a>

- PlatformIO
- KiCAD
- Node.js / Yarn + Webpack

### - CONTROLLER<a id="controller"></a>
**tinyUPS** is originally based on [WEMOS S2 mini](https://www.wemos.cc/en/latest/s2/s2_mini.html) board. However, it can be adapted to other ESP32 boards with minor changes in firmware.
All board and build settings are in [platformio.ini](platformio.ini), [configure.json](configure.json), and the UPS driver header file. If the communication interface of a particular UPS is not SPI, you need to create a new UPS driver and update the PCB accordingly.

<table cellpadding="0" cellspacing="0" width="100%">
<tr>
<td width="50px" style="text-align:center; padding-top:20px;">

![Development](https://friconix.com/png/fi-cnsuxt-handshake-solid.png)

</td>
<td>

If you've created a new driver please share it by creating merge request or attaching it in discussions.

</td>
</tr>
</table>

### - PCB<a id="pcb"></a>
The [current PCB](schematics/CAM/tinyUPS.kicad_pcb) is designed for DIY fabrication via the CAM method. If you want it manufactured professionally, you may want to refine the layout.
Since most UPS controllers use a 5V data bus, a level shifter is required to communicate safely with the ESP32 along with a small step-down PSU.

[Bill of materials](schematics/CAM/tinyUPS.csv). Instead of BSS138 MOSFETs, any compatible type (e.g., IRLML2502) can be used.

If you are using the `S2 mini` board, desolder the built-in LDO IC (ME6211C33) when supplying regulated 3.3V directly to the 3.3V pin. Keeping the LDO is possible if powered via USB/VBUS, though serial upload/debugging behavior depends on your wiring. See [WEMOS S2 mini schematics](datasheet/sch_s2_mini_v1.0.0.pdf).

The included driver reads an SPI LCD bus on a specific UPS controller (`Vica B-Flow Revolution 900VA`). Other UPS models will likely use a different protocol or interface; feel free to ask for help in [Discussions](https://github.com/way5/tinyUPS/discussions).

### - Web UI<a id="webui"></a>

The v1.4.0 Web UI is built with vanilla ES modules, Tailwind CSS, zero runtime third-party JS dependencies, custom HiDPI `<canvas>` line charts, and a CSS Grid power-outage heatmap (~280 KB total in `web/data/`, gzip-compressed with `ETag` + `immutable` caching and serialized API polling tailored for `ESPAsyncWebServer`).

UI translations are located in [./web/src/lang](./web/src/lang) (`en.json`, `es.json`, `ru.json`). You can add or remove locales by updating `SUPPORTED_LANGS` and `RESOURCES` in [web/src/includes/i18n.js](web/src/includes/i18n.js), where index `0` is the fallback locale. Removing unused locales reduces filesystem image size.

To build only the Web UI assets manually with `yarn`:

```bash
yarn build:prod
```

To build `firmware.bin` and `filesystem.bin` (which automatically runs `yarn build:prod` via [scripts/post.py](scripts/post.py)) and upload to the board:

```bash
platformio run -e esp32s2_lolin
platformio run -e esp32s2_lolin -t buildfs
platformio run -e esp32s2_lolin -t upload -t uploadfs
```

> **Note:** Upgrading from an older FFat-based release requires a one-time USB flash (`platformio run -e esp32s2_lolin -t upload -t uploadfs`) to write the updated `spiffs` LittleFS partition table (`partitions.csv`) and filesystem image.

## **+ BUILD**<a id="build"></a>

### - CONFIGURATION<a id="configuration"></a>

Build-time constants and pin mappings live in [configure.json](./configure.json) (under `common` and per-environment sections like `esp32s2_lolin`). If you add a new parameter, run `Rebuild IntelliSense Index` in PlatformIO so IDE definitions stay in sync.

| PARAMETER | DESCRIPTION |
|:---|:---|
| system_log_size | Max size before rotation for the system log file (bytes) |
| snmp_log_size | Max size before rotation for the SNMP agent log file (bytes) |
| mtemp_log_size | Max size before rotation for the temperature telemetry log (bytes) |
| mdata_log_size | Max size before rotation for the power/battery event log (bytes) |
| ups_rated_input_voltage | Nominal input voltage value (V) |
| ups_rated_input_freq | Nominal input frequency (Hz) |
| ups_rated_low_input_voltage_threshold | Nominal low threshold of the input voltage (V) |
| ups_rated_high_input_voltage_threshold | Nominal high threshold for input voltage (V) |
| ups_rated_output_voltage | Nominal output voltage (V) |
| ups_rated_output_freq | Nominal output frequency (Hz) |
| battery_rated_charge_capacity_ah | Nominal UPS battery capacity (Ah) |
| ups_rated_battery_amps_max | Nominal UPS battery current (Amps) |
| wifi_reconnect_method | WiFi reconnection strategy (`see below`) |
| wifi_discovered_length | Max number of APs returned per WiFi scan |

### - WiFi CONNECTION STRATEGIES<a id="reconnect_strategy"></a>

If **tinyUPS** loses its Wi-Fi connection, you can configure whether it falls back to AP mode (`<model>.XXXX` setup/recovery network) or remains in STA mode retrying the configured AP via `wifi_reconnect_method` in [configure.json](./configure.json).

| METHOD_ID | DESCRIPTION |
|:---:|:---|
| 1 | Non-blocking STA connection with exponential backoff (`15s -> 30s -> 60s -> 60s -> 60s`, ~3m45s). If still disconnected after 5 attempts, switches to AP mode until reboot. |
| 2 <sub>[D]</sub> | Same exponential STA backoff (~3m45s) before falling back to AP mode. While in AP mode with 0 connected clients, retries STA every 120 seconds automatically. |
| 3 | Remains in STA mode indefinitely and retries reconnection every 120 seconds. |
| 4 | Relies on built-in `WiFi.setAutoReconnect(true)` in STA mode. |

>***[D]*** - the default method

## **+ SETUP**<a id="setup"></a>
When you first run **tinyUPS**, it boots in AP mode (`tinyUPS.01.XXXX` Wi-Fi network). The default AP passphrase (`config.apkey`) is defined in [src/helpers.h](src/helpers.h). Once connected, open `http://192.168.4.1` in a browser.

![tinyUPS setup page](doc/s0.jpg)

When setup is completed, **tinyUPS** restarts and connects to your Wi-Fi network using DHCP.

You can restart the device, toggle cooling manually, or reset configuration defaults via **Control Panel -> Service Menu**:

![tinyUPS service menu](doc/i2.jpg)

and confirm in the prompt dialog:

![tinyUPS confirmation](doc/i3.jpg)


## **+ CONTROL PANEL**<a id="control_panel"></a>

The Control Panel displays live UPS metrics, ESP32 heap health, interactive Canvas temperature/RAM charts (with `sessionStorage` live history, drag-to-zoom, and mobile touch tooltips), lazy-loaded historical temperature & power-outage heatmap tabs, and system/SNMP logs. Up to 3 concurrent authenticated sessions are supported with sliding idle timeouts.

![tinyUPS dashboard charts](doc/i0.jpg)

Firmware (`firmware.bin`) and Web UI filesystem (`filesystem.bin`) updates can be uploaded from **Configuration -> Update** (firmware uploads validate the ESP32 `0xE9` image header, and if LittleFS ever fails to mount, the device automatically starts a minimal recovery server at `/` for OTA restoration).

After initial setup, it is strongly recommended to change the default `AP key` and generate the `device serial number` under **Configuration -> Security** and **Configuration -> SNMP** respectively.


## **+ DEVELOPMENT**<a id="development"></a>

### - DRIVERS<a id="drivers"></a>
Every UPS driver must implement: `upsDriverInit`, `upsDriverLoop`, `upsDriverDeinit`, and `upsDriverGetCurrentBatteryLifeTime` (see [src/upsdriver/vica_bflow_rev900.cpp](src/upsdriver/vica_bflow_rev900.cpp)).
You may also customize the NTC thermistor driver in [src/thdriver/m52a102.cpp](src/thdriver/m52a102.cpp) (currently calibrated for a 1k MF52A NTC thermistor) to match your hardware.

### - DEBUG<a id="debug"></a>
Uncomment `-D DEBUG_ESP_PORT=Serial` in [platformio.ini](platformio.ini) to enable the interactive serial monitor. Type `?` to list available diagnostic commands (`config`, `wlstatus`, `printfs`, `freemem`, `dropauth`, `uptime`, `battemp`, `fanon`/`fanoff`, `reboot`, etc.).

![tinyUPS serial monitor](doc/i4.jpg)

## **+ PHOTOS**<a id="photos"></a>

| ![tinyUPS PCB](./doc/e0.jpg) | ![thermistor](./doc/e1.jpg) | ![PCB](./doc/e2.jpg) | ![UPS LCD](./doc/e4.jpg) | ![UPS exterior](./doc/e5.jpg) |
|:---:|:---:|:---:|:---:|:---:|

## **+ EXTERNAL RESOURCES**<a id="external"></a>

- Arduino [SNMP agent](https://github.com/0neblock/Arduino_SNMP) by #0neblock
- [ESPAsyncWebServer](https://github.com/ESP32Async/ESPAsyncWebServer) & [AsyncTCP](https://github.com/ESP32Async/AsyncTCP)
- Icons by [Tabler Icons](https://tabler.io/)
