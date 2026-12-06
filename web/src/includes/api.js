/**
 * Serialized HTTP request client tailored for ESP32 AsyncWebServer.
 * Limits concurrent in-flight connections to avoid exhausting lwIP TCP PCBs
 * and FFat file descriptors, enforces per-request AbortController timeouts,
 * and handles 401 session expiration centrally.
 */

const MAX_CONCURRENT_REQUESTS = 2;
const DEFAULT_TIMEOUT_MS = 10000;

let activeCount = 0;
const pendingQueue = [];

/**
 * Drain queued requests up to MAX_CONCURRENT_REQUESTS
 */
function drainQueue() {
    while (activeCount < MAX_CONCURRENT_REQUESTS && pendingQueue.length > 0) {
        const next = pendingQueue.shift();
        next();
    }
}

/**
 * Validate that a parsed JSON value is a non-null, non-empty object or array.
 * Replaces broken `r.length != 0` checks on plain JS objects (where {}.length === undefined).
 *
 * @param {*} val
 * @returns {boolean}
 */
export function isNonEmptyResponse(val) {
    if (val === null || val === undefined) return false;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === 'object') return Object.keys(val).length > 0;
    if (typeof val === 'string') return val.length > 0;
    return true;
}

/**
 * Execute an HTTP request through the concurrency limiter.
 *
 * @param {string} url
 * @param {Object} [options]
 * @param {string} [options.method='POST']
 * @param {'json'|'text'} [options.responseType='json']
 * @param {BodyInit|URLSearchParams|HTMLFormElement|null} [options.body=null]
 * @param {number} [options.timeout=10000]
 * @param {Record<string,string>} [options.headers]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<any>}
 */
export function apiRequest(url, options = {}) {
    const {
        method = 'POST',
        responseType = 'json',
        body = null,
        timeout = DEFAULT_TIMEOUT_MS,
        headers = {},
        signal: externalSignal = null
    } = options;

    return new Promise((resolve, reject) => {
        const run = async () => {
            activeCount++;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeout);

            const onExternalAbort = () => controller.abort();
            if (externalSignal) {
                if (externalSignal.aborted) {
                    clearTimeout(timer);
                    activeCount--;
                    drainQueue();
                    reject(new DOMException('Aborted', 'AbortError'));
                    return;
                }
                externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }

            try {
                let payload = body;
                if (typeof HTMLFormElement !== 'undefined' && body instanceof HTMLFormElement) {
                    payload = new URLSearchParams(new FormData(body));
                }

                const resp = await fetch(url, {
                    method,
                    body: payload,
                    headers,
                    credentials: 'same-origin',
                    signal: controller.signal
                });

                if (resp.status === 401) {
                    window.location.reload();
                    const err = new Error('Unauthorized');
                    err.status = 401;
                    reject(err);
                    return;
                }

                if (!resp.ok) {
                    const text = await resp.text().catch(() => '');
                    const err = new Error(text || `HTTP ${resp.status}`);
                    err.status = resp.status;
                    err.responseText = text;
                    reject(err);
                    return;
                }

                const data = responseType === 'text' ? await resp.text() : await resp.json();
                resolve(data);
            } catch (err) {
                reject(err);
            } finally {
                clearTimeout(timer);
                if (externalSignal) {
                    externalSignal.removeEventListener('abort', onExternalAbort);
                }
                activeCount--;
                drainQueue();
            }
        };

        pendingQueue.push(run);
        drainQueue();
    });
}
