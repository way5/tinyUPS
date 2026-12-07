/**
 * Zero-dependency, XSS-safe vanilla JS log syntax highlighter for tinyUPS
 * (`#logsys` and `#logsnmp`).
 *
 * Security & Performance:
 *  - Builds DOM strictly via DocumentFragment / createElement / textContent (no innerHTML).
 *  - Caches last rendered (text, variant) per target element so periodic polling refreshes
 *    skip unnecessary DOM rebuilds when log contents are unchanged.
 *
 * Supported presentation variants (`LOG_VARIANTS`):
 *  - 'terminal'   (default): Obsidian-violet / light console with full-width boot rules
 *  - 'structured' (reserved for future use): Columnar rows with colored severity rail, fixed timestamp column & pill badge
 *  - 'compact'   : High-density minimal inline accents preserving maximum visible lines
 */

// Note: 'structured' ("Cards" button, index.log.cards) is commented out for now and may be enabled in the future.
export const LOG_VARIANTS = ['terminal', /* 'structured', */ 'compact'];

// Matches lifecycle dividers like "-- init STA --" or "-- init at ports: 161 / 162"
const BANNER_RE = /^--\s+.+?(?:\s+--)?$/;

// Matches leading timestamp ("05 Dec,2026 23:13:04: " or unsynced "_: ")
const TIMESTAMP_RE = /^(\d{2}\s+[A-Za-z]{3},\d{4}\s+\d{2}:\d{2}:\d{2}|_):\s*(.*)$/;

// Matches leading severity marker: (!!), (!), or (i)
const SEVERITY_RE = /^(\(!!\)|\(!\)|\(i\))\s*(.*)$/;

const SEVERITY_META = {
    '(!!)': { cls: 'log-sev-crit', /* label: 'CRIT' // Reserved for future 'structured' view */ },
    '(!)': { cls: 'log-sev-warn', /* label: 'WARN' // Reserved for future 'structured' view */ },
    '(i)': { cls: 'log-sev-info', /* label: 'INFO' // Reserved for future 'structured' view */ }
};

// Single-pass inline tokenizer ordered from most-specific to general patterns
const INLINE_TOKEN_RE = new RegExp(
    [
        '(?<oid>\\.\\d+(?:\\.\\d+){3,})',
        '(?<net>\\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\\b|\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b)',
        '(?<path>(?:\\/[\\w.-]+)+|\\b(?:firmware|filesystem)\\.bin\\b)',
        '(?<host>\\b(?:[a-z0-9-]+\\.)+(?:org|com|net|gov|edu|io|local|lan|home|int|info|biz|de|ru|uk|fr|nl|ch|ca|au|jp|es|it|pl|ua|br|cn)\\b)',
        '(?<ok>\\b(?:ON|on[- ]line|connected|logged-in|recovered|success|normal|saved|updated|started)\\b)',
        '(?<err>\\b(?:OFF|on battery|hardware failure bypass|attempt to SET|logged out|too large|read-only|disconnected|failed|faulty|fault|low|rejected|invalid|error|mismatch|timeout|erased|erase|fallback|unsupported|panic|brownout|overload)\\b)',
        '(?<kw>\\b(?:GetBulkRequest|GetRequest|GetNextRequest|SetRequest|SNMP_VERSION_\\d+|SNMP|SET|GET|OID|trap|inform|logrotate|sync|NVS|SPI|NTP|STA|AP|UDP|OTA|WDT|config|reboot|reset)\\b)',
        '(?<num>(?:tz|dl)\\([-+]?\\d+\\)|\\(slot \\d+\\)|-?\\d+(?:\\.\\d+)?(?:%|(?:°C|mV|V|Hz|kB|KB|B)\\b)|\\[-?\\d+\\])'
    ].join('|'),
    'g'
);

const TOKEN_GROUP_CLASS = {
    oid: 'log-tok-oid',
    net: 'log-tok-net',
    path: 'log-tok-path',
    host: 'log-tok-host',
    ok: 'log-tok-ok',
    err: 'log-tok-err',
    kw: 'log-tok-kw',
    num: 'log-tok-num'
};

function createSpan(className, text) {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
}

/**
 * Tokenize message body into plain text nodes and semantic <span> tokens
 */
function appendHighlightedBody(parent, text) {
    if (!text) return;
    INLINE_TOKEN_RE.lastIndex = 0;
    let cursor = 0;
    let match;

    while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
        if (match.index > cursor) {
            parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
        }

        const groups = match.groups || {};
        let tokCls = null;
        for (const key in TOKEN_GROUP_CLASS) {
            if (groups[key] !== undefined) {
                tokCls = TOKEN_GROUP_CLASS[key];
                break;
            }
        }

        if (tokCls) {
            parent.appendChild(createSpan(tokCls, match[0]));
        } else {
            parent.appendChild(document.createTextNode(match[0]));
        }
        cursor = INLINE_TOKEN_RE.lastIndex;
    }

    if (cursor < text.length) {
        parent.appendChild(document.createTextNode(text.slice(cursor)));
    }
}

export default class LogHighlighter {
    /**
     * @param {Object} [options]
     * @param {'sys'|'snmp'} [options.mode='sys']
     * @param {'terminal'|'compact'} [options.variant='terminal'] ('structured' reserved for future use)
     */
    constructor(options = {}) {
        this.mode = options.mode === 'snmp' ? 'snmp' : 'sys';
        this.variant = LOG_VARIANTS.includes(options.variant) ? options.variant : 'terminal';
        this.filter = options.filter === 'warn' ? 'warn' : 'all';
        this._cache = new WeakMap();
    }

    setVariant(variant, el = null) {
        if (!LOG_VARIANTS.includes(variant)) return;
        this.variant = variant;
        if (el) {
            const cached = this._cache.get(el);
            if (cached) {
                this.render(el, cached.rawText, true);
            }
        }
    }

    /**
     * Filter displayed log lines ('all' | 'warn') without mutating underlying raw log text.
     * @param {'all'|'warn'} filter
     * @param {HTMLElement|null} el
     */
    setFilter(filter, el = null) {
        this.filter = filter === 'warn' ? 'warn' : 'all';
        if (el) {
            const cached = this._cache.get(el);
            if (cached) {
                this.render(el, cached.rawText, true);
            }
        }
    }

    /**
     * Parse raw log text and render highlighted DOM rows into `el`
     *
     * @param {HTMLElement} el
     * @param {string} rawText
     * @param {boolean} [force=false]
     * @returns {boolean} true if DOM was updated
     */
    render(el, rawText, force = false) {
        if (!el) return false;
        const text = typeof rawText === 'string' ? rawText : '';
        const prev = this._cache.get(el);
        if (!force && prev && prev.rawText === text && prev.variant === this.variant && prev.filter === this.filter) {
            return false;
        }

        // Apply active variant class on target container
        LOG_VARIANTS.forEach(v => el.classList.remove(`log-variant-${v}`));
        el.classList.add(`log-variant-${this.variant}`);
        el.setAttribute('data-log-variant', this.variant);

        const frag = document.createDocumentFragment();
        const lines = text.split(/\r?\n/);
        let renderedCount = 0;

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            if (!rawLine) continue;

            // 1. Lifecycle banner lines (e.g. "-- init STA --")
            if (BANNER_RE.test(rawLine.trim())) {
                if (this.filter === 'warn') continue;
                const row = document.createElement('div');
                row.className = 'log-line log-line-banner';
                row.appendChild(createSpan('log-banner-text', rawLine.trim()));
                frag.appendChild(row);
                renderedCount++;
                continue;
            }

            let remainder = rawLine;

            // 2. Leading timestamp ("05 Dec,2026 23:13:04:" or "_:")
            let tsVal = null;
            const tsMatch = remainder.match(TIMESTAMP_RE);
            if (tsMatch) {
                tsVal = tsMatch[1];
                remainder = tsMatch[2];
            }

            // 3. Leading severity tag ("(i)", "(!)", "(!!)")
            const sevMatch = remainder.match(SEVERITY_RE);
            const marker = sevMatch ? sevMatch[1] : null;
            if (this.filter === 'warn' && marker !== '(!)' && marker !== '(!!)') {
                continue;
            }
            if (sevMatch) {
                remainder = sevMatch[2];
            }

            const row = document.createElement('div');
            row.className = 'log-line';

            if (tsVal !== null) {
                row.appendChild(
                    createSpan(tsVal === '_' ? 'log-ts log-ts-unsynced' : 'log-ts', tsVal === '_' ? 'unsynced' : tsVal)
                );
            }

            if (marker) {
                const meta = SEVERITY_META[marker];
                if (meta) {
                    row.classList.add(meta.cls);
                    // Preserved for future 'structured' ("Cards") variant:
                    // const badgeLabel = this.variant === 'structured' ? meta.label : marker;
                    const badgeLabel = marker;
                    row.appendChild(createSpan(`log-badge ${meta.cls}`, badgeLabel));
                }
            }

            // 4. Message body tokens
            const msgSpan = document.createElement('span');
            msgSpan.className = 'log-msg';
            appendHighlightedBody(msgSpan, remainder);
            row.appendChild(msgSpan);

            frag.appendChild(row);
            renderedCount++;
        }

        if (renderedCount === 0 && this.filter === 'warn' && text.trim().length > 0) {
            frag.appendChild(createSpan('log-empty', '0 (!) / (!!)'));
        }

        el.textContent = '';
        el.appendChild(frag);
        this._cache.set(el, { rawText: text, variant: this.variant, filter: this.filter });
        return true;
    }
}

/**
 * Convenience functional helper for one-off highlighting
 */
export function highlightLog(el, rawText, options = {}) {
    const instance = new LogHighlighter(options);
    instance.render(el, rawText, true);
    return instance;
}
