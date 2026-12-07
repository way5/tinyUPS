import './setup.scss';
import { tinyUPS, ohSnap, $restURL, t, apiRequest, isNonEmptyResponse } from './common.js';
import Tooltip from './includes/tooltip.js';
import Modal from './includes/modal.js';

Object.assign(tinyUPS, {
    initPage: function () {
        const resetBtn = document.querySelector('button.reset-solo');
        resetBtn?.addEventListener('click', () => {
            this.doReboot(resetBtn, resetBtn);
        });

        apiRequest($restURL.setupPageDataUrl, { method: 'POST' })
            .then(r => {
                if (isNonEmptyResponse(r) && r.mac) {
                    const macEl = document.querySelector('.ap-mac-address');
                    if (macEl) macEl.textContent = `MAC: ${r.mac}`;
                } else {
                    ohSnap(t('setup.js.errNoInitReceived'), this.err);
                }
            })
            .catch(err => this.handleErrorResponse(err));

        document.querySelector('select[name="ssid"]')?.addEventListener('change', () => {
            document.querySelector('input[name="ssidkey"]')?.focus();
        });

        const cfgPanel = document.getElementById('setup-panel-config');
        const otaPanel = document.getElementById('setup-panel-ota');
        let isFlipping = false;

        const flipSetupPanel = (fromEl, toEl) => {
            if (!fromEl || !toEl || isFlipping) return;
            isFlipping = true;
            fromEl.classList.remove('is-flipping-in');
            fromEl.classList.add('is-flipping-out');
            setTimeout(() => {
                fromEl.classList.add('hidden');
                fromEl.classList.remove('is-flipping-out');
                toEl.classList.remove('hidden');
                toEl.classList.add('is-flipping-in');
                setTimeout(() => {
                    toEl.classList.remove('is-flipping-in');
                    isFlipping = false;
                }, 260);
            }, 220);
        };

        document.getElementById('setup-to-ota')?.addEventListener('click', () => {
            flipSetupPanel(cfgPanel, otaPanel);
        });
        document.getElementById('setup-to-config')?.addEventListener('click', () => {
            flipSetupPanel(otaPanel, cfgPanel);
        });

        this.initOtaInputs();
        Tooltip();
        Modal();
    },

    doSetup: async function () {
        const form = document.querySelector('form[name="setup"]');
        if (!form) return;

        const loginVal = form.querySelector('[name="login"]')?.value || '';
        const passVal = form.querySelector('[name="pass"]')?.value || '';

        const loginFormat = /^([a-z0-9]+)(?=.{2,})/;
        if (!loginFormat.test(loginVal)) {
            ohSnap(t('setup.js.infLoginAlert'), this.info);
            return;
        }
        const passFormat = /^(((?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])))(?=.{6,})/;
        if (!passFormat.test(passVal)) {
            ohSnap(t('setup.js.infPassAlert'), this.info);
            return;
        }

        try {
            const r = await apiRequest($restURL.setupUrl, {
                method: 'POST',
                body: form
            });
            if (r?.setup === 'fail') {
                if (r.err === 'sta') {
                    ohSnap(t('setup.js.infNoWiFiConnect'), this.info);
                    return;
                }
                if (r.err === 'data') {
                    ohSnap(t('setup.js.infWrongParams'), this.info);
                    return;
                }
            } else if (r?.setup === 'done') {
                document.getElementById('modal')?.classList.add('show');
                return;
            }
            ohSnap(t('setup.js.errServerResponse'), this.err);
        } catch (err) {
            this.handleErrorResponse(err);
        }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    tinyUPS.init();
    tinyUPS.getSurvey();
    document.querySelector('form[name="setup"]')?.addEventListener('submit', e => {
        e.preventDefault();
        tinyUPS.doSetup();
    });
});
