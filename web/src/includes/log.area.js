import { $baseURL } from './url';
import { apiRequest } from './api';

/**
 * Scroll a log element cleanly to its bottom
 */
export const containerScrollBottom = el => {
    if (!el) return;
    el.scroll({ top: el.scrollHeight, behavior: 'smooth' });
};

/**
 * Log viewer widget backed by serialized apiRequest with in-flight deduplication
 * and XSS-safe textContent rendering.
 */
export default class logArea {
    constructor(el) {
        this.obj = el;
        this.url = el?.getAttribute('data-url') || '';
        this.name = el?.getAttribute('data-name') || '';
        this.inFlight = false;
    }

    async reload(onError = null) {
        if (!this.obj || !this.url || this.inFlight) return;
        this.inFlight = true;
        try {
            const text = await apiRequest($baseURL + this.url, {
                method: 'POST',
                responseType: 'text'
            });
            if (text && text.length > 0) {
                const target = this.obj.querySelector('.logdata');
                if (target) {
                    // Use textContent instead of innerHTML to prevent XSS from log entries
                    target.textContent = text;
                    containerScrollBottom(target);
                }
            }
        } catch (err) {
            if (typeof onError === 'function') {
                onError(err);
            }
        } finally {
            this.inFlight = false;
        }
    }
}
