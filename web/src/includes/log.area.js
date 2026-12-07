import { $baseURL } from './url';
import { apiRequest } from './api';
import LogHighlighter from './log.highlighter';
import { settings } from './settings';

/**
 * Scroll a log element cleanly to its bottom
 */
export const containerScrollBottom = el => {
    if (!el) return;
    el.scroll({ top: el.scrollHeight, behavior: 'smooth' });
};

/**
 * Log viewer widget backed by serialized apiRequest with in-flight deduplication
 * and XSS-safe DOM syntax highlighting.
 */
export default class logArea {
    constructor(el) {
        this.obj = el;
        this.url = el?.getAttribute('data-url') || '';
        this.name = el?.getAttribute('data-name') || '';
        this.inFlight = false;
        this.lastText = '';
        this.highlighter = new LogHighlighter({
            mode: el?.id === 'logsnmp' ? 'snmp' : 'sys',
            variant: settings.get('logVariant', 'terminal'),
            filter: settings.get('logFilter', 'all')
        });
    }

    setVariant(variant) {
        const target = this.obj?.querySelector('.logdata');
        this.highlighter.setVariant(variant, target);
    }

    setFilter(filter) {
        const target = this.obj?.querySelector('.logdata');
        this.highlighter.setFilter(filter, target);
    }

    getRawText() {
        return this.lastText || this.obj?.querySelector('.logdata')?.textContent || '';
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
                this.lastText = text;
                const target = this.obj.querySelector('.logdata');
                if (target) {
                    const updated = this.highlighter.render(target, text);
                    if (updated) {
                        containerScrollBottom(target);
                    }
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
