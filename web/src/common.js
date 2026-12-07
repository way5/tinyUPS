import './common.scss';
import { t, localizeDOM } from './includes/i18n';
import { ohSnap, ohSnapX } from './includes/toast';
import { $baseURL, $restURL } from './includes/url';
import { apiRequest, isNonEmptyResponse } from './includes/api';
import { settings } from './includes/settings';

const ohSnapConfig = {
    info: {
        title: t('js.alertInfo'),
        styles: {
            bg: 'bg-green-500 dark:bg-green-600',
            border: 'border-green-700',
            icon: 'ohsnap-info bg-white dark:bg-white bg-[length:28px_28px] bg-no-repeat bg-center'
        },
        duration: 7000
    },
    warn: {
        title: t('js.alertWarn'),
        styles: {
            bg: 'bg-yellow-500 dark:bg-yellow-600',
            border: 'border-yellow-700',
            icon: 'ohsnap-warn bg-white dark:bg-white bg-[length:28px_28px] bg-no-repeat bg-center'
        },
        duration: 7000
    },
    err: {
        title: t('js.alertErr'),
        styles: {
            bg: 'bg-red-500 dark:bg-red-700',
            border: 'border-red-700',
            icon: 'ohsnap-err bg-white dark:bg-white bg-[length:28px_28px] bg-no-repeat bg-center'
        },
        duration: 7000
    }
};

const MAX_SURVEY_RETRIES = 10;

const tinyUPS = {
    rebootCountdownIntl: 10000,
    updateCountdown: 10000,
    err: ohSnapConfig.err,
    warn: ohSnapConfig.warn,
    info: ohSnapConfig.info,
    // Versions injected at compile time via webpack.DefinePlugin (avoids bundling full JSON configs)
    uiVer: typeof __UI_VER__ !== 'undefined' ? __UI_VER__ : '',
    fwVer: typeof __FW_VER__ !== 'undefined' ? __FW_VER__ : '',
    _surveyInFlight: false,
    _surveyTimer: null,
    _surveyAttempts: 0,
    _countdownTimers: new WeakMap(),

    /**
     * Document-scope initializer shared across all pages.
     */
    init: function () {
        document.getElementById('dmode')?.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            settings.displayMode(true);
        });

        // Password visibility toggle
        document.querySelectorAll('button.showkey').forEach(btn => {
            btn.addEventListener('click', e => {
                e.preventDefault();
                const input = btn.parentElement?.querySelector('input');
                if (!input) return;
                const nextType = input.type === 'text' ? 'password' : 'text';
                input.type = nextType;
                btn.classList.toggle('active', nextType === 'text');
            });
        });

        // Wi-Fi site survey button
        document.getElementById('dosurvey')?.addEventListener('click', e => {
            e.preventDefault();
            this.getSurvey();
        });

        // Footer version stamp
        const ghLink = document.querySelector('a[data-i18n="[title]gotoGithubLink"]');
        if (ghLink) {
            ghLink.insertAdjacentText(
                'beforeend',
                `${new Date().getFullYear()} (fw: ${this.fwVer} / ui: ${this.uiVer})`
            );
        }

        if (typeof this.initPage === 'function') {
            this.initPage();
        }

        localizeDOM(document);
    },

    handleErrorResponse: function (err) {
        if (err && err.status === 401) {
            window.location.reload();
            return;
        }
        if (err && err.name === 'AbortError') {
            console.warn('Request timed out or aborted');
        } else {
            console.error(err);
        }
        ohSnap(t('js.errCommunication'), this.err);
    },

    cancelSurvey: function () {
        if (this._surveyTimer) {
            clearTimeout(this._surveyTimer);
            this._surveyTimer = null;
        }
        this._surveyAttempts = 0;
        this._surveyInFlight = false;
    },

    getSurvey: async function (isRetry = false) {
        if (this._surveyInFlight) return;

        if (!isRetry) {
            this.cancelSurvey();
        }
        if (this._surveyAttempts >= MAX_SURVEY_RETRIES) {
            this._surveyAttempts = 0;
            ohSnap(t('js.errNoWiFiDetect'), this.warn);
            return;
        }

        this._surveyInFlight = true;
        this._surveyAttempts++;

        try {
            const r = await apiRequest($restURL.surveyUrl, { method: 'POST', timeout: 15000 });
            if (r && r.delay !== undefined) {
                const delay = Math.max(1000, parseInt(r.delay, 10) || 2000);
                ohSnap(
                    delay > 0 ? t('js.scanRepeatIn', { ds: delay / 1000.0 }) : t('js.scanInProgress'),
                    this.info
                );
                this._surveyTimer = setTimeout(() => {
                    this.getSurvey(true);
                }, delay);
            } else if (Array.isArray(r) && r.length > 0) {
                this._surveyAttempts = 0;
                const list = document.querySelector('select[name="ssid"]');
                if (!list) return;

                const currentSSID = list.value;
                const selectedOpt = list.options[list.selectedIndex];
                const currentSSIDtext = selectedOpt ? selectedOpt.textContent : '';
                this.scanResult = r;
                list.textContent = '';

                const addListNode = (val, label) => {
                    const node = document.createElement('option');
                    node.value = val;
                    // Use textContent instead of innerHTML so special characters in SSIDs cannot inject HTML
                    node.textContent = label;
                    list.appendChild(node);
                };

                const optionText = item => {
                    let enc = 'TKIP';
                    switch (item.e) {
                        case 4: enc = 'CCMP'; break;
                        case 5: enc = 'WEP'; break;
                        case 7: enc = 'NONE'; break;
                        case 8: enc = 'AUTO'; break;
                    }
                    return `${item.s} (ENC: ${enc} RSSI: ${item.r})`;
                };

                if (currentSSID) {
                    addListNode(currentSSID, currentSSIDtext || currentSSID);
                }

                for (let i = 0; i < r.length; i++) {
                    const item = r[i];
                    if (!item || !item.s) continue;
                    if (item.s !== currentSSID) {
                        addListNode(item.s, optionText(item));
                    } else if (list.selectedIndex >= 0) {
                        list.options[list.selectedIndex].textContent = optionText(item);
                    }
                }
                ohSnap(t('js.scanComplete'), this.info);
            } else {
                this._surveyAttempts = 0;
                ohSnap(t('js.errNoWiFiDetect'), this.err);
            }
        } catch (err) {
            this._surveyAttempts = 0;
            this.handleErrorResponse(err);
        } finally {
            this._surveyInFlight = false;
        }
    },

    /**
     * Render a countdown in `whereTo` and invoke `thenDo` once at 0,
     * properly clearing the interval on completion or re-invocation.
     */
    showCountdownAt: function (whereTo, duration, thenDo = null, step = 1000) {
        const el = typeof whereTo === 'string' ? document.querySelector(whereTo) : whereTo;
        if (!el) {
            console.warn(`no elements like: ${whereTo} for countdown counter`);
            return;
        }

        const prevTimer = this._countdownTimers.get(el);
        if (prevTimer) {
            clearInterval(prevTimer);
        }

        let countdown = Math.max(1, Math.round(duration / step));
        el.textContent = String(countdown);

        const timerId = setInterval(() => {
            countdown -= 1;
            if (countdown >= 0) {
                el.textContent = String(countdown);
            }
            if (countdown <= 0) {
                clearInterval(timerId);
                this._countdownTimers.delete(el);
                if (typeof thenDo === 'function') {
                    thenDo();
                }
            }
        }, step);

        this._countdownTimers.set(el, timerId);
    },

    doReboot: async function (countdownEl, controlEl = null) {
        if (controlEl) {
            controlEl.setAttribute('disabled', 'disabled');
            controlEl.classList.add('disabled');
        }
        try {
            const r = await apiRequest($restURL.rebootURL, { method: 'POST' });
            if (isNonEmptyResponse(r) && r.done === true) {
                ohSnap(t('js.deviceIsRebooting'), this.info);
                this.showCountdownAt(countdownEl, this.rebootCountdownIntl, () => {
                    window.location.reload();
                });
            } else {
                ohSnap(t('js.errDoReboot'), this.err);
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    /**
     * Bind OTA firmware/filesystem file inputs with filename validation.
     * Shared between dashboard Control Panel and initial AP Setup OTA panel.
     *
     * @param {Function|null} onBeforeUpload optional hook (e.g., stop dashboard pollers)
     */
    initOtaInputs: function (onBeforeUpload = null) {
        const bindOtaInput = (name, wrongKey) => {
            const input = document.querySelector(`input[name="${name}"]`);
            input?.addEventListener('change', event => {
                event.preventDefault();
                if (!input.files || input.files.length === 0) return;
                if (input.files[0].name !== input.accept) {
                    ohSnap(t(wrongKey), this.warn);
                    input.value = '';
                    return;
                }
                if (typeof onBeforeUpload === 'function') {
                    onBeforeUpload();
                }
                this.sendUpdate(input);
            });
        };
        bindOtaInput('firmware', 'index.js.updateWrongFirmware');
        bindOtaInput('filesystem', 'index.js.updateWrongFilesystem');
    },

    sendUpdate: async function (el) {
        if (!el?.files?.[0]) return;
        const loader = document.getElementById('modal-loader');
        loader?.classList.add('show');

        const formData = new FormData();
        formData.append(el.name, el.files[0]);

        try {
            await apiRequest($restURL.updateUrl, {
                method: 'POST',
                body: formData,
                timeout: 120000
            });
            ohSnap(t('js.updateSuccessful'), this.info);
            this.showCountdownAt('#cntr835', this.updateCountdown, () => {
                window.location.reload();
            });
        } catch (_) {
            ohSnap(t('js.errUpdateFailed'), this.warn);
            loader?.classList.remove('show');
        } finally {
            el.value = '';
        }
    }
};

window.tinyUPS = tinyUPS;

export { tinyUPS, ohSnap, ohSnapX, $restURL, $baseURL, t, apiRequest, isNonEmptyResponse, settings };
