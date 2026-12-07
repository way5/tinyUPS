import './login.scss';
import { tinyUPS, ohSnap, $restURL, t, apiRequest, isNonEmptyResponse } from './common.js';
import Modal from './includes/modal.js';

Object.assign(tinyUPS, {
    initPage: function () {
        Modal();
    },

    doLogin: async function () {
        const form = document.querySelector('form[name="login"]');
        if (!form) return;
        try {
            const r = await apiRequest($restURL.loginUrl, {
                method: 'POST',
                body: form
            });
            if (isNonEmptyResponse(r) && r.login !== 'err') {
                if (r.login === 'repeat') {
                    document.getElementById('modal-alert')?.classList.add('show');
                } else {
                    window.location.reload();
                }
            } else if (isNonEmptyResponse(r) && r.err) {
                ohSnap(r.err, this.warn);
            } else {
                ohSnap(t('js.errLoginFailed'), this.err);
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    tinyUPS.init();
    document.querySelector('form[name="login"]')?.addEventListener('submit', e => {
        e.preventDefault();
        tinyUPS.doLogin();
    });
});
