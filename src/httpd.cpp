/*
#####################################################################################
# File: httpd.cpp                                                                   #
# File Created: Monday, 22nd May 2023 4:02:52 pm                                    #
# Author: Sergey Ko                                                                 #
# Last Modified: Sunday, 8th June 2025 12:00:45 am                                  #
# Modified By: Sergey Ko                                                            #
# License: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt)                       #
#####################################################################################
# CHANGELOG:                                                                        #
#####################################################################################
*/

#include "httpd.h"
#include <esp_system.h>

/**
 * @brief Print a JSON-escaped string directly into an AsyncResponseStream
 *        so special characters in scanned Wi-Fi SSIDs cannot break JSON parsing.
 */
static void printJsonEscaped(AsyncResponseStream *res, const char *s)
{
    if (s == nullptr)
        return;
    while (*s != '\0')
    {
        unsigned char c = static_cast<unsigned char>(*s++);
        if (c == '"' || c == '\\')
        {
            res->print('\\');
            res->print(static_cast<char>(c));
        }
        else if (c < 0x20)
        {
            // Strip ASCII control characters
            continue;
        }
        else
        {
            res->print(static_cast<char>(c));
        }
    }
}

/**
 * @brief Register full HTTP routes and start AsyncWebServer
 */
void httpdInit()
{
    // HTML, CSS & JS
    httpd.on("/", HTTP_GET, httpdGetHtmlPage);
    httpd.on("/logout", HTTP_GET, httpdGetLogout);
    httpd.on("/c.css", HTTP_GET, httpdGetStyleChunk);
    httpd.on("/i.css", HTTP_GET, httpdGetStyleChunk);
    // Transitional routes so v1.3.x filesystem pages still load cleanly right after a v1.4.0 firmware OTA
    httpd.on("/l.css", HTTP_GET, httpdGetOptionalStyleChunk);
    httpd.on("/s.css", HTTP_GET, httpdGetOptionalStyleChunk);
    httpd.on("/e.css", HTTP_GET, httpdGetOptionalStyleChunk);
    httpd.on("/c.js", HTTP_GET, httpdGetScriptChunk);
    httpd.on("/l.js", HTTP_GET, httpdGetScriptChunk);
    httpd.on("/i.js", HTTP_GET, httpdGetScriptChunk);
    httpd.on("/e.js", HTTP_GET, httpdGetScriptChunk);
    httpd.on("/s.js", HTTP_GET, httpdGetScriptChunk);
    httpd.on(resFavicon, HTTP_GET, httpdGetFavicon);
    // FONTS (woff2 only; legacy .ttf removed to save flash and connections)
    httpd.on("/bold.woff2", HTTP_GET, httpdGetWoffFonts);
    httpd.on("/reg.woff2", HTTP_GET, httpdGetWoffFonts);
    // POST
    httpd.on("/survey", HTTP_POST, httpdPostSiteSurvey);
    httpd.on("/setup-init", HTTP_POST, httpdPostSetupInit);
    httpd.on("/setup", HTTP_POST, httpdPostSetup);
    httpd.on("/login", HTTP_POST, httpdPostLogin);
    httpd.on("/logsys", HTTP_POST, httpdPostSysLog);
    httpd.on("/logsnmp", HTTP_POST, httpdPostSnmpLog);
    httpd.on("/infograph", HTTP_POST, httpdPostInfoGraph);
    httpd.on("/montmpr", HTTP_POST, httpdPostMonTmpLog);
    httpd.on("/monbdata", HTTP_POST, httpdPostMonBDtaLog);
    httpd.on("/genserial", HTTP_POST, httpdPostGenSerial);
    // DASHBOARD DATA
    httpd.on("/getdashbrd", HTTP_POST, httpdPostGetDashbrd);
    // CONFIG
    httpd.on("/getconfig", HTTP_POST, httpdPostGetConfig);
    httpd.on("/setconfigsys", HTTP_POST, httpdPostSetConfigSystem);
    httpd.on("/setconfigsnmp", HTTP_POST, httpdPostSetConfigSNMP);
    httpd.on("/setconfigsec", HTTP_POST, httpdPostSetConfigSecurity);
    // SYSTEM
    httpd.on("/reboot", HTTP_POST, httpdPostReboot);
    httpd.on("/coolingctrl", HTTP_POST, httpdPostControlCooling);
    httpd.on("/reset", HTTP_POST, httpdPostReset);
    httpd.on("/update", HTTP_POST, httpdPostUpgradeResponder, httpdPostUpgradeReceiver);

    httpd.onNotFound(httpdGetHtmlError);

    httpd.begin();

    systemEvent.isActiveHttpd = true;
}

/**
 * @brief Minimal inline recovery web server started when FFat fails to mount,
 *        keeping firmware & filesystem OTA recovery reachable instead of bricking.
 */
void httpdInitSafeMode()
{
    static const char recoveryHtml[] PROGMEM =
        "<!doctype html><html><head><meta charset='utf-8'><title>tinyUPS Recovery</title></head>"
        "<body style='font-family:sans-serif;max-width:480px;margin:40px auto'>"
        "<h2>tinyUPS Recovery Mode</h2>"
        "<p>Storage partition failed to mount. Upload <code>filesystem.bin</code> or <code>firmware.bin</code>:</p>"
        "<form method='POST' action='/update' enctype='multipart/form-data'>"
        "<input type='file' name='update' accept='.bin' required><br><br>"
        "<button type='submit'>Upload &amp; Reboot</button></form></body></html>";

    httpd.on("/", HTTP_GET, [](AsyncWebServerRequest *req) {
        req->send(200, mimeTextHtml, recoveryHtml);
    });
    httpd.on("/update", HTTP_POST, httpdPostUpgradeResponder, httpdPostUpgradeReceiver);
    httpd.begin();
    systemEvent.isActiveHttpd = true;
}

/**
 * @brief Service routine: expires inactive session slots using rollover-safe elapsed time
 */
void httpdLoop()
{
    unsigned long nowMs = millis();
    unsigned long maxLifetimeMs = static_cast<unsigned long>(config.authTimeoutMax) * 1000UL;
    for (uint8_t i = 0; i < session_t::MAX_SESSIONS; i++)
    {
        if (session.slots[i].token[0] != '\0' && (nowMs - session.slots[i].lastActivity) >= maxLifetimeMs)
        {
#if DEBUG == 3
            __DF("(i) drop auth slot %u by idle timeout (%lu ms)\n", i, maxLifetimeMs);
#endif
            memset(session.slots[i].token, '\0', sizeof(session.slots[i].token));
            session.slots[i].lastActivity = 0;
        }
    }
}

/*
 * UTILS
 */

/**
 * @brief Generate unpredictable 32-hex-char session token from hardware RNG
 */
static void generateSessionToken(char *out, size_t outSize)
{
    snprintf(out, outSize, "%08lx%08lx%08lx%08lx",
             static_cast<unsigned long>(esp_random()),
             static_cast<unsigned long>(esp_random()),
             static_cast<unsigned long>(esp_random()),
             static_cast<unsigned long>(esp_random()));
}

/**
 * @brief Find the active session slot index matching the request's TINYUPSSID cookie, or -1
 */
static int findSessionSlot(AsyncWebServerRequest *req)
{
    const AsyncWebHeader *cookie = req->getHeader(headerCookie);
    if (cookie == nullptr)
    {
        return -1;
    }

    const String &cookieVal = cookie->value();
    for (uint8_t i = 0; i < session_t::MAX_SESSIONS; i++)
    {
        if (session.slots[i].token[0] == '\0')
            continue;
        char expected[80] = {0};
        snprintf(expected, sizeof(expected), "%s%s", cookieName, session.slots[i].token);
        if (cookieVal.indexOf(expected) != -1)
        {
            return static_cast<int>(i);
        }
    }
    return -1;
}

/**
 * @brief Check if a client has a valid active session cookie and refresh its sliding idle timer
 *
 * @param req
 * @return true if authorized
 */
bool isAuthorized(AsyncWebServerRequest *req)
{
    // In safe-mode recovery without filesystem/auth configured, allow OTA upload in AP mode
    if (!systemEvent.isActiveFilesystem && WiFi.getMode() != WIFI_MODE_STA)
    {
        return true;
    }

    int slotIdx = findSessionSlot(req);
    if (slotIdx < 0)
    {
        return false;
    }

    // Sliding idle timeout: active dashboard polling keeps the session alive
    session.slots[slotIdx].lastActivity = millis();
    return true;
}

/**
 * @brief Prepare and send a response with ETag / Cache-Control / gzip headers
 *
 * @param req
 * @param file
 * @param mime
 * @param gzipped
 * @param res
 * @param cacheable true for immutable static assets (.css, .js, .woff2, .ico)
 */
void httpdRespond(AsyncWebServerRequest *req, const char *file, const char *mime, bool gzipped, AsyncWebServerResponse *res, bool cacheable)
{
    bool isEmptyResponse = false;

    if (res == nullptr)
    {
        if (!systemEvent.isActiveFilesystem || !FFat.exists(file))
        {
            req->send(404, mimeTextPlain, "Not found");
            return;
        }

        // Check ETag for cacheable static assets to return 304 without touching FATFS stream
        if (cacheable)
        {
            const AsyncWebHeader *inm = req->getHeader(headerIfNoneMatch);
            char etag[32] = {0};
            snprintf(etag, sizeof(etag), "\"%s\"", VERSION_UI);
            if (inm != nullptr && inm->value().equals(etag))
            {
                AsyncWebServerResponse *notMod = req->beginResponse(304);
                notMod->addHeader(headerETag, etag);
                notMod->addHeader(headerCacheControl, "public, max-age=31536000, immutable");
                req->send(notMod);
                return;
            }
        }

        // Open the file explicitly instead of passing (FFat, path) to AsyncFileResponse:
        // ESPAsyncWebServer 3.12.1 checks `if (!_content.available())` on the FS overload, which is
        // false for valid 0-byte log files (e.g. /logs/montmp before first 5-min log) and causes
        // a 500 "Invalid data in handler" failure.
        File f = FFat.open(file, FILE_READ);
        if (!f)
        {
            req->send(404, mimeTextPlain, "Not found");
            return;
        }

        if (f.size() == 0)
        {
            f.close();
            res = req->beginResponse(200, mime, "");
            isEmptyResponse = true;
        }
        else
        {
            res = req->beginResponse(f, String(file), mime, false, nullptr);
            if (res == nullptr)
            {
                f.close();
                req->send(500, mimeTextPlain, "FS read error");
                return;
            }
        }
    }

    // Unset stale session cookie when serving the login page
    if (strcmp(file, resPageLogin) == 0 && req->hasHeader(headerCookie))
    {
        const AsyncWebHeader *cookie = req->getHeader(headerCookie);
        if (cookie != nullptr && !cookie->value().isEmpty() && cookie->value().indexOf(cookieNameReset) == -1)
        {
            res->addHeader(headerSetCookie, cookieNameReset);
        }
    }

    if (cacheable)
    {
        char etag[32] = {0};
        snprintf(etag, sizeof(etag), "\"%s\"", VERSION_UI);
        res->addHeader(headerETag, etag);
        res->addHeader(headerCacheControl, "public, max-age=31536000, immutable");
    }
    else
    {
        res->addHeader(headerCacheControl, "no-cache, no-store, must-revalidate");
    }

    if (gzipped && !isEmptyResponse)
    {
        res->addHeader("Content-Encoding", "gzip");
        res->addHeader(headerVary, "Accept-Encoding");
    }

    req->send(res);
}

/**
 * @brief Returns the source of any *.htm page
 */
void httpdGetHtmlPage(AsyncWebServerRequest *req)
{
    String path = req->url();
    const char *fname = resPageLogin;

    if (WiFi.getMode() != WIFI_MODE_STA)
    {
        fname = resPageSetup;
    }
    else if (isAuthorized(req))
    {
        fname = (path.compareTo("/") == 0) ? resPageIndex : resPageError;
    }

    httpdRespond(req, fname, mimeTextHtml, true, nullptr, false);
}

/**
 * @brief 404 handler
 */
void httpdGetHtmlError(AsyncWebServerRequest *req)
{
    if (req->method() == HTTP_GET)
    {
        httpdRespond(req, resPageError, mimeTextHtml, true, nullptr, false);
    }
    else
    {
        httpdJsonErrResponse(req, "not found", 404);
    }
}

void httpdGetStyleChunk(AsyncWebServerRequest *req)
{
    httpdRespond(req, req->url().c_str(), mimeTextCss, true, nullptr, true);
}

/**
 * @brief Transitional handler for legacy v1.3.x CSS chunks (/l.css, /s.css, /e.css).
 *        Serves from FFat if present, or returns empty 200 CSS on v1.4.0 filesystems.
 */
void httpdGetOptionalStyleChunk(AsyncWebServerRequest *req)
{
    if (systemEvent.isActiveFilesystem && FFat.exists(req->url().c_str()))
    {
        httpdRespond(req, req->url().c_str(), mimeTextCss, true, nullptr, true);
        return;
    }
    AsyncWebServerResponse *res = req->beginResponse(200, mimeTextCss, "");
    res->addHeader(headerCacheControl, "no-cache");
    req->send(res);
}

void httpdGetScriptChunk(AsyncWebServerRequest *req)
{
    httpdRespond(req, req->url().c_str(), mimeAppJS, true, nullptr, true);
}

void httpdGetFavicon(AsyncWebServerRequest *req)
{
    httpdRespond(req, resFavicon, mimeImgXICN, true, nullptr, true);
}

void httpdGetWoffFonts(AsyncWebServerRequest *req)
{
    httpdRespond(req, req->url().c_str(), mimeWoffFonts, false, nullptr, true);
}

void httpdJsonErrResponse(AsyncWebServerRequest *req, const char *descr, const int code)
{
    char buf[96] = {0};
    snprintf(buf, sizeof(buf), "{\"err\": \"%s\"}", descr ? descr : "error");
    req->send(code, mimeAppJSON, buf);
}

/*
 * REQUESTS
 */

/**
 * @brief Upgrade process result responder
 */
void httpdPostUpgradeResponder(AsyncWebServerRequest *req)
{
    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON, 128U);
    bool hadError = false;

    if (!updaterInProgress() && Update.hasError())
    {
        res->setCode(500);
        res->printf(jsonUpdateERR, Update.errorString());
        hadError = true;
#if DEBUG == 3
        __DF("(!) update failed: %s\n", Update.errorString());
#endif
    }
    else if (updaterHasErrors())
    {
        res->setCode(500);
        res->printf(jsonUpdateERR, String(updaterLastError()).c_str());
        hadError = true;
#if DEBUG == 3
        __DF("(!) filesystem update failed: %d\n", updaterLastError());
#endif
    }
    else
    {
        res->print(jsonUpdateOK);
    }

    // Free any allocated FS updater buffer regardless of outcome
    updaterReset();

    res->addHeader("Connection", "close");
    req->send(res);

    if (hadError)
    {
        // On failed update in normal mode, allow device to recover or reboot cleanly
        systemEvent.updateInProgress = false;
    }
    scheduleReboot();
}

/**
 * @brief Upgrade process upload chunk handler
 */
void httpdPostUpgradeReceiver(AsyncWebServerRequest *req, String filename, size_t index, uint8_t *data, size_t len, bool final)
{
    if (!isAuthorized(req) && !(!systemEvent.isActiveFilesystem && WiFi.getMode() != WIFI_MODE_STA))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }

    if (!index)
    {
#if DEBUG == 3
        __DF("received update: %s\n", filename.c_str());
#endif
        logsys.enqueuets("(i) received update: %s", filename.c_str());

        systemEvent.updateInProgress = true;

        if (filename.indexOf("filesystem") != -1)
        {
            snmpagent.kill();
            if (systemEvent.isActiveFilesystem)
            {
                FFat.end();
                systemEvent.isActiveFilesystem = false;
            }
            if (!updaterGetReady())
            {
#if DEBUG == 3
                __DF("(!) partition access error\n");
#endif
                goto upgrade_fatal;
            }
        }
        else
        {
            // Sanity-check ESP32 firmware image header magic byte (0xE9) before touching flash
            if (len == 0 || data == nullptr || data[0] != 0xE9)
            {
                logsys.enqueuets("(!) rejected firmware upload: invalid ESP32 image magic");
                Update.abort();
                goto upgrade_fatal;
            }
            // NOTE: Fixed misplaced parenthesis around U_FLASH (previously evaluated comma operator!)
            size_t sketchSpace = (ESP.getFreeSketchSpace() - 0x1000) & 0xFFFFF000;
            if (!Update.begin(sketchSpace, U_FLASH))
            {
                logsys.enqueuets("(!!) OTA init failed: %s", Update.errorString());
#if DEBUG == 3
                __DF("(!) firmware update init error: %s\n", Update.errorString());
#endif
                goto upgrade_fatal;
            }
        }
#if DEBUG == 3
        __D("[upgrading].");
#endif
    }

    // Receive data & flush to flash
    if (updaterInProgress())
    {
        if (!updaterWriteData(data, len, final))
        {
            goto upgrade_fatal;
        }
#if DEBUG == 3
        __D(F("."));
#endif
    }
    else if (!Update.hasError())
    {
        if (Update.write(data, len) != len)
        {
            logsys.enqueuets("(!!) OTA write error: %s", Update.errorString());
#if DEBUG == 3
            __DF("(!) firmware write fatal error: %s\n", Update.errorString());
#endif
            goto upgrade_fatal;
        }
#if DEBUG == 3
        else
        {
            __D(F("."));
        }
#endif
    }
    else
    {
        logsys.enqueuets("(!!) OTA update error: %s", Update.errorString());
#if DEBUG == 3
        __DF("(!) update error: %s\n", Update.errorString());
#endif
        goto upgrade_fatal;
    }

    if (final)
    {
        if (updaterInProgress())
        {
#if DEBUG == 3
            __DF("\n(i) filesystem update success / file size: %uB\n", (index + len));
#endif
        }
        else if (Update.end(true))
        {
#if DEBUG == 3
            __DF("\n(i) firmware update success / file size: %uB\n", (index + len));
#endif
            logsys.enqueuets("(i) firmware update success / file size: %uB", (index + len));
        }
        else
        {
            logsys.enqueuets("(!!) OTA finalize failed: %s", Update.errorString());
#if DEBUG == 3
            __DF("\n(!) unexpected termination on update: %s\n", Update.errorString());
#endif
        }
    }
    return;

upgrade_fatal:
    updaterReset();
    if (systemEvent.isActiveFilesystem)
    {
        systemEvent.updateInProgress = false;
    }
    scheduleReboot(true);
}

/**
 * @brief Network survey data (async non-blocking Wi-Fi scan)
 */
void httpdPostSiteSurvey(AsyncWebServerRequest *req)
{
    int16_t result = WiFi.scanComplete();
    // 0 - nothing found, -1 - scan running, -2 - scan not started/failed
    if (result == 0 || result == -2)
    {
        result = WiFi.scanNetworks(true, false, false, (unsigned long)WIFI_DISCOVERED_LENGTH);
    }

#if DEBUG == 3
    __DF("(i) %d networks:\n", result);
#endif

    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);

    if (result == 0)
    {
        res->print("{\"err\": \"No networks found\"}");
    }
    else if (result > 0)
    {
        String ssid = "";
        int32_t rssi = 0;
        uint8_t encType = 0;
        uint8_t *bssid = nullptr;
        int32_t channel = 0;

        res->print("[");
        for (uint8_t cntr = 0; cntr < static_cast<uint8_t>(result); cntr++)
        {
            WiFi.getNetworkInfo(cntr, ssid, encType, rssi, bssid, channel);
            res->print("{\"s\":\"");
            printJsonEscaped(res, ssid.c_str());
            res->printf("\",\"r\":%ld,\"e\":%d}", static_cast<long>(rssi), encType);
            if (cntr != static_cast<uint8_t>(result - 1))
            {
                res->print(",");
            }
        }
        res->print("]");
    }
    else if (result == -1)
    {
        res->print("{\"delay\":4000}");
    }
    else
    {
        res->print("{\"delay\":2000}");
    }

    req->send(res);

    if (result >= 0)
    {
        WiFi.scanDelete();
    }
}

/**
 * @brief Logout current session slot (or all slots if none matched) and redirect to /
 */
void httpdGetLogout(AsyncWebServerRequest *req)
{
    AsyncWebServerResponse *res = req->beginResponse(302);
    int slotIdx = findSessionSlot(req);
    if (slotIdx >= 0)
    {
        memset(session.slots[slotIdx].token, '\0', sizeof(session.slots[slotIdx].token));
        session.slots[slotIdx].lastActivity = 0;
    }
    else
    {
        for (uint8_t i = 0; i < session_t::MAX_SESSIONS; i++)
        {
            memset(session.slots[i].token, '\0', sizeof(session.slots[i].token));
            session.slots[i].lastActivity = 0;
        }
    }
    res->addHeader(headerLocation, "/");
    res->addHeader(headerSetCookie, cookieNameReset);
    logsys.enqueuets("(i) %s is logged out", config.admLogin);
    httpdRespond(req, resPageLogin, mimeTextHtml, true, res, false);
}

/**
 * @brief Setup page initialization data
 */
void httpdPostSetupInit(AsyncWebServerRequest *req)
{
    if (WiFi.getMode() == WIFI_MODE_APSTA)
    {
        char doc[48] = {0};
        snprintf(doc, sizeof(doc), "{\"mac\": \"%s\"}", WiFi.macAddress().c_str());
        req->send(200, mimeAppJSON, doc);
    }
    else
    {
        httpdJsonErrResponse(req, "setup is already completed", 403);
    }
}

/**
 * @brief Receive initial device setup data
 */
void httpdPostSetup(AsyncWebServerRequest *req)
{
    if (WiFi.getMode() == WIFI_MODE_APSTA)
    {
        String login = req->arg("login");
        String pass = req->arg("pass");
        String ssid = req->arg("ssid");
        String ssidkey = req->arg("ssidkey");

        if (ssid.length() == 0 || ssidkey.length() == 0 || login.length() == 0 || pass.length() == 0)
        {
            req->send(200, mimeAppJSON, "{\"setup\": \"fail\",\"err\":\"data\"}");
            return;
        }

        eemem.setSSID(ssid.c_str());
        eemem.setSSIDKEY(ssidkey.c_str());
        eemem.setAdmLogin(login.c_str());
        eemem.setAdmPassw(pass.c_str());
        if (eemem.commit())
        {
            logsys.enqueuets("(i) initial setup saved, SSID: %s", ssid.c_str());
        }
        else
        {
            logsys.enqueuets("(!) initial setup save failed");
        }

        req->send(200, mimeAppJSON, "{\"setup\": \"done\"}");
        scheduleReboot();
    }
    else
    {
        httpdJsonErrResponse(req, "setup is already completed", 403);
    }
}

/**
 * @brief Authenticate admin user and issue HttpOnly session cookie
 */
void httpdPostLogin(AsyncWebServerRequest *req)
{
    String login = req->arg("login");
    String pass = req->arg("pass");

    if (login.length() == 0 || pass.length() == 0)
    {
        httpdJsonErrResponse(req, "empty request", 400);
        return;
    }

    char doc[64] = {0};
    char cookie[128] = {0};
    bool cookieAuth = false;

    if (strcmp(config.admLogin, login.c_str()) == 0 && strcmp(config.admPassw, pass.c_str()) == 0)
    {
        // Select the first empty slot, or evict the longest-idle slot when all slots are busy
        uint8_t targetIdx = 0;
        unsigned long oldestActivity = session.slots[0].lastActivity;
        for (uint8_t i = 0; i < session_t::MAX_SESSIONS; i++)
        {
            if (session.slots[i].token[0] == '\0')
            {
                targetIdx = i;
                break;
            }
            if ((millis() - session.slots[i].lastActivity) > (millis() - oldestActivity))
            {
                oldestActivity = session.slots[i].lastActivity;
                targetIdx = i;
            }
        }

        char token[40] = {0};
        generateSessionToken(token, sizeof(token));
        strlcpy(session.slots[targetIdx].token, token, sizeof(session.slots[targetIdx].token));
        session.slots[targetIdx].lastActivity = millis();

        snprintf(cookie, sizeof(cookie), "%s%s%s%u", cookieName, session.slots[targetIdx].token, cookieName2, config.authTimeoutMax);
        strlcpy(doc, jsonLoginOK, sizeof(doc));
        cookieAuth = true;
        logsys.enqueuets("(i) %s is logged-in (slot %u)", login.c_str(), targetIdx);
    }
    else
    {
        logsys.enqueuets("(!) login rejected: %s", login.c_str());
        strlcpy(doc, jsonLoginERR, sizeof(doc));
    }

    AsyncWebServerResponse *res = req->beginResponse(200, mimeAppJSON, doc);
    if (cookieAuth)
    {
        res->addHeader(headerSetCookie, cookie);
    }
    req->send(res);
}

/**
 * @brief Returns JSON encoded status data for dashboard
 */
void httpdPostGetDashbrd(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }

    multi_heap_info_t mem;
    heap_caps_get_info(&mem, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);

    char batDate[16] = {0};
    str2dt(config.BatteryLastReplaceDate, batDate);

    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);

    res->printf(maskDashbrd01,
                WiFi.localIP().toString().c_str(),
                WiFi.subnetMask().toString().c_str(),
                WiFi.gatewayIP().toString().c_str(),
                WiFi.BSSIDstr().c_str(),
                WiFi.SSID().c_str(),
                WiFi.macAddress().c_str(),
                (mem.total_free_bytes / 1024.00),
                (mem.largest_free_block / 1024.0));
    res->printf(maskDashbrd02,
                monitor.getSysTemp(),
                monitorData.upsAdvInputLineVoltage,
                (monitorData.upsHighPrecInputFrequency / 10),
                monitorData.upsAdvOutputVoltage,
                monitorData.upsAdvOutputFrequency,
                monitor.getBatTemp(),
                systemEvent.isActiveSnmpAgent,
                monitorData.upsBasicOutputStatus,
                monitorData.upsBasicBatteryStatus,
                monitorData.upsDiagBatteryStatus,
                monitorData.upsAdvBatteryCapacity);
    res->printf(maskDashbrd03,
                monitorData.upsAdvOutputLoad,
                monitor.getUPSLifeTimeSeconds(),
                monitor.isCooling(),
                ntp.uptimeSeconds(),
                ntp.getTimestamp(),
                batDate);

    req->send(res);
}

/*
 * CONFIG
 */

/**
 * @brief GET SYSTEM/SNMP/SECURITY config
 */
void httpdPostGetConfig(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }

    char b[16] = {0};
    str2dt(config.BatteryLastReplaceDate, b);

    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);

    res->printf(maskGetConfig01,
                config.batteryTempLT,
                config.batteryTempUT,
                config.deviceTempLT,
                config.deviceTempUT,
                config.ntpServer,
                config.ntpServerFB,
                config.ntpSyncInterval);
    res->printf(maskGetConfig02,
                config.ntpTimeOffset,
                config.ntpDaylightOffset,
                config.ssid,
                config.ssidkey,
                config.apkey,
                config.snmpPort,
                config.snmpTrapPort,
                config.sysLocation);
    res->printf(maskGetConfig03,
                config.sysContact,
                b,
                config.authTimeoutMax,
                config.snmpGetCN,
                config.snmpSetCN,
                config.admLogin,
                config.admPassw,
                config.upsSerialNumber);

    req->send(res);
}

/**
 * @brief POST SYSTEM config
 */
void httpdPostSetConfigSystem(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->print("{");

    String battmplt = req->arg("battmplt");
    String battmput = req->arg("battmput");
    String devtmplt = req->arg("devtmplt");
    String devtmput = req->arg("devtmput");
    String ntpsrv = req->arg("ntpsrv");
    String ntpsrvfb = req->arg("ntpsrvfb");
    String ntpsrvsitl = req->arg("ntpsrvsitl");
    String ntptmoff = req->arg("ntptmoff");
    String ntpdloff = req->arg("ntpdloff");
    String ssid = req->arg("ssid");
    String ssidkey = req->arg("ssidkey");

    float t1 = static_cast<float>(atof(battmplt.c_str()));
    t1 = (t1 != 0 ? t1 : 60);
    res->print("\"battmplt\":");
    res->print(eemem.setBatteryTempLT(t1) ? "true" : "false");

    t1 = static_cast<float>(atof(battmput.c_str()));
    t1 = (t1 != 0 ? t1 : 60);
    res->print(",\"battmput\":");
    res->print(eemem.setBatteryTempUT(t1) ? "true" : "false");

    t1 = static_cast<float>(atof(devtmplt.c_str()));
    t1 = (t1 != 0 ? t1 : 65);
    res->print(",\"devtmplt\":");
    res->print(eemem.setDeviceTempLT(t1) ? "true" : "false");

    t1 = static_cast<float>(atof(devtmput.c_str()));
    t1 = (t1 != 0 ? t1 : 65);
    res->print(",\"devtmput\":");
    res->print(eemem.setDeviceTempUT(t1) ? "true" : "false");

    if (ntpsrv.length() == 0)
        ntpsrv = "pool.ntp.org";
    res->print(",\"ntpsrv\":");
    res->print(eemem.setNTPServer(ntpsrv.c_str()) ? "true" : "false");

    if (ntpsrvfb.length() == 0)
        ntpsrvfb = "time.google.com";
    res->print(",\"ntpsrvfb\":");
    res->print(eemem.setNTPServerFB(ntpsrvfb.c_str()) ? "true" : "false");

    uint16_t t2 = static_cast<uint16_t>(atoi(ntpsrvsitl.c_str()));
    t2 = (t2 != 0 ? t2 : 1800);
    res->print(",\"ntpsrvsitl\":");
    res->print(eemem.setNTPSyncInterval(t2) ? "true" : "false");

    res->print(",\"ntptmoff\":");
    res->print(eemem.setNTPTimeOffset(ntptmoff.c_str()) ? "true" : "false");

    res->print(",\"ntpdloff\":");
    res->print(eemem.setNTPDaylightOffset(ntpdloff.c_str()) ? "true" : "false");

    if (ssid.length() != 0 && ssidkey.length() != 0)
    {
        res->print(",\"ssid\":");
        res->print(eemem.setSSID(ssid.c_str()) ? "true" : "false");
        res->print(",\"ssidkey\":");
        res->print(eemem.setSSIDKEY(ssidkey.c_str()) ? "true" : "false");
    }
    else
    {
        res->print(",\"ssid\":false,\"ssidkey\":false");
    }
    logsys.enqueuets(eemem.commit() ? "(i) system config updated" : "(!) system config save failed");

    res->print("}");
    req->send(res);

    // Schedule NTP sync in loopTask instead of blocking AsyncTCP
    ntp.requestSync();
}

/**
 * @brief POST SNMP config
 */
void httpdPostSetConfigSNMP(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->print("{");

    String snmpport = req->arg("snmpport");
    // Accept both "snmptraport" and "snmptrapport" for backwards compatibility
    String snmptrapport = req->hasArg("snmptraport") ? req->arg("snmptraport") : req->arg("snmptrapport");
    String snmploctn = req->arg("snmploctn");
    String snmpcontct = req->arg("snmpcontct");
    String snmpbatrpldt = req->arg("snmpbatrpldt");

    uint16_t t1 = static_cast<uint16_t>(atoi(snmpport.c_str()));
    t1 = (t1 != 0 ? t1 : 161);
    res->print("\"snmpport\":");
    res->print(eemem.setSNMPPort(t1) ? "true" : "false");

    t1 = static_cast<uint16_t>(atoi(snmptrapport.c_str()));
    t1 = (t1 != 0 ? t1 : 162);
    res->print(",\"snmptraport\":");
    res->print(eemem.setSNMPTrapPort(t1) ? "true" : "false");

    res->print(",\"snmploctn\":");
    res->print(eemem.setSysLocation(snmploctn.c_str()) ? "true" : "false");
    res->print(",\"snmpcontct\":");
    res->print(eemem.setSysContact(snmpcontct.c_str()) ? "true" : "false");

    if (snmpbatrpldt.length() != 0)
    {
        char buffer[16] = {0};
        dt2str(snmpbatrpldt.c_str(), buffer);
        res->print(",\"snmpbatrpldt\":");
        res->print(eemem.setBatteryLastReplaceDate(buffer) ? "true" : "false");
    }
    else
    {
        res->print(",\"snmpbatrpldt\":false");
    }
    logsys.enqueuets(eemem.commit() ? "(i) SNMP config updated" : "(!) SNMP config save failed");

    res->print("}");
    req->send(res);
}

/**
 * @brief Set Security settings
 */
void httpdPostSetConfigSecurity(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->print("{");

    String authtmout = req->arg("authtmout");
    String snmpgckey = req->arg("snmpgckey");
    String snmpsckey = req->arg("snmpsckey");
    String adlogin = req->arg("adlogin");
    String adpass = req->arg("adpass");
    String apkey = req->arg("apkey");

    uint16_t t1 = static_cast<uint16_t>(atoi(authtmout.c_str()));
    t1 = (t1 != 0 ? t1 : 1800);

    res->print("\"authtmout\":");
    res->print(eemem.setAuthTimeoutMax(t1) ? "true" : "false");
    res->print(",\"snmpgckey\":");
    res->print(eemem.setGetCN(snmpgckey.c_str()) ? "true" : "false");
    res->print(",\"snmpsckey\":");
    res->print(eemem.setSetCN(snmpsckey.c_str()) ? "true" : "false");

    if (adlogin.length() != 0 && adpass.length() != 0)
    {
        res->print(",\"adlogin\":");
        res->print(eemem.setAdmLogin(adlogin.c_str()) ? "true" : "false");
        res->print(",\"adpass\":");
        res->print(eemem.setAdmPassw(adpass.c_str()) ? "true" : "false");
    }
    else
    {
        res->print(",\"adlogin\":false,\"adpass\":false");
    }

    if (apkey.length() >= 16 && apkey.length() <= 32)
    {
        res->print(",\"apkey\":");
        res->print(eemem.setApKey(apkey.c_str()) ? "true" : "false");
    }
    else
    {
        res->print(",\"apkey\":false");
    }

    logsys.enqueuets(eemem.commit() ? "(i) security config updated" : "(!) security config save failed");
    res->print("}");
    req->send(res);
}

void httpdPostSysLog(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    httpdRespond(req, logsys.getName(), mimeTextPlain, false);
}

void httpdPostSnmpLog(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    httpdRespond(req, logsnmp.getName(), mimeTextPlain, false);
}

/**
 * @brief Returns JSON object of the latest system state parameters
 */
void httpdPostInfoGraph(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }

    char ts[24] = {0};
    multi_heap_info_t mem;
    heap_caps_get_info(&mem, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    ntp.timestampToString(ts);

    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->printf(maskInfoGraph,
                ts,
                monitor.getSysTemp(),
                monitor.getBatTemp(),
                (mem.total_free_bytes / 1024.00),
                (mem.largest_free_block / 1024.0));
    req->send(res);
}

void httpdPostMonTmpLog(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    httpdRespond(req, logTempMon.getName(), mimeTextPlain, false);
}

void httpdPostMonBDtaLog(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    httpdRespond(req, logDataMon.getName(), mimeTextPlain, false);
}

/**
 * @brief Generate device serial number
 */
void httpdPostGenSerial(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }

    char b[10] = {0};
    uint16_t salt = static_cast<uint16_t>(random(10000, 0xFFFF));
    ntp.getDatetime(b, "%Y%m%d", sizeof(b));
    snprintf(config.upsSerialNumber, sizeof(config.upsSerialNumber), "%.8s.%u", b, salt);

    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->printf(maskDeviceSerial, config.upsSerialNumber);
    req->send(res);

    if (eemem.commit())
    {
        logsys.enqueuets("(i) serial number updated: %s", config.upsSerialNumber);
    }
    else
    {
        logsys.enqueuets("(!) serial number save failed");
    }
}

void httpdPostReboot(AsyncWebServerRequest *req)
{
    if (isAuthorized(req) || WiFi.getMode() == WIFI_MODE_APSTA)
    {
        logsys.enqueuets("(i) reboot requested");
        req->send(200, mimeAppJSON, "{\"done\":true}");
        scheduleReboot();
    }
    else
    {
        httpdJsonErrResponse(req, "auth");
    }
}

void httpdPostControlCooling(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    AsyncResponseStream *res = req->beginResponseStream(mimeAppJSON);
    res->print("{\"isclng\":");
    if (monitor.isCooling())
    {
        monitor.coolingSwitchOff();
        res->print("false}");
        logsys.enqueuets("(i) switch cooler OFF manually");
    }
    else
    {
        monitor.coolingSwitchOn();
        res->print("true}");
        logsys.enqueuets("(i) switch cooler ON manually");
    }
    req->send(res);
}

void httpdPostReset(AsyncWebServerRequest *req)
{
    if (!isAuthorized(req))
    {
        httpdJsonErrResponse(req, "auth");
        return;
    }
    logsys.enqueuets("(!) NVS config erase started");
    eemem.restore();
    req->send(200, mimeAppJSON, "{\"done\":true}");
    scheduleReboot();
}
