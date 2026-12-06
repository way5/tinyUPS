/**
 * Lightweight zero-dependency i18n module replacing i18next + jquery-i18next + languageDetector.
 * Supports:
 *  - ?lng= query override, localStorage caching, and navigator language detection
 *  - nested dot keys ("index.js.coolerIsOn")
 *  - {{var}} interpolation
 *  - Intl.PluralRules plural keys (_one, _few, _many, _other)
 *  - data-i18n="[prepend|append|html|title|value]key" and data-i18n-options JSON attributes
 */
import en from '../lang/en.json';
import es from '../lang/es.json';
import ru from '../lang/ru.json';

const SUPPORTED_LANGS = ['en', 'es', 'ru'];
const RESOURCES = { en, es, ru };
const STORAGE_KEY = 'i18nextLng';

function detectLanguage() {
    try {
        const params = new URLSearchParams(window.location.search);
        const qLng = params.get('lng');
        if (qLng) {
            const base = qLng.toLowerCase().split('-')[0];
            if (SUPPORTED_LANGS.includes(base)) {
                localStorage.setItem(STORAGE_KEY, base);
                return base;
            }
        }
    } catch (_) {}

    try {
        const nav = (navigator.language || navigator.userLanguage || '').toLowerCase().split('-')[0];
        if (SUPPORTED_LANGS.includes(nav)) {
            return nav;
        }
    } catch (_) {}

    try {
        const saved = (localStorage.getItem(STORAGE_KEY) || '').toLowerCase().split('-')[0];
        if (SUPPORTED_LANGS.includes(saved)) {
            return saved;
        }
    } catch (_) {}

    return SUPPORTED_LANGS[0];
}

const currentLang = detectLanguage();
let pluralRules = null;
try {
    pluralRules = new Intl.PluralRules(currentLang);
} catch (_) {
    pluralRules = null;
}

function resolveKey(dict, key) {
    if (!dict || !key) return undefined;
    const parts = key.split('.');
    let node = dict;
    for (let i = 0; i < parts.length; i++) {
        if (node === null || node === undefined || typeof node !== 'object') return undefined;
        node = node[parts[i]];
    }
    return node;
}

function lookupTranslation(lang, key, count) {
    const dict = RESOURCES[lang]?.translation;
    if (!dict) return undefined;

    if (typeof count === 'number') {
        const rule = pluralRules ? pluralRules.select(count) : count === 1 ? 'one' : 'other';
        const pluralHit =
            resolveKey(dict, `${key}_${rule}`) ??
            resolveKey(dict, `${key}_other`);
        if (typeof pluralHit === 'string') return pluralHit;
    }

    const exact = resolveKey(dict, key);
    return typeof exact === 'string' ? exact : undefined;
}

/**
 * Translate a key with optional interpolation/plural variables
 *
 * @param {string} key
 * @param {Record<string, any>} [vars]
 * @returns {string}
 */
export function t(key, vars = undefined) {
    const count = vars && typeof vars.count === 'number' ? vars.count : undefined;
    let str =
        lookupTranslation(currentLang, key, count) ??
        lookupTranslation(SUPPORTED_LANGS[0], key, count) ??
        key;

    if (vars && typeof str === 'string') {
        str = str.replace(/\{\{(\w+)\}\}/g, (_, name) =>
            vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : ''
        );
    }
    return str;
}

/**
 * Localize all `[data-i18n]` elements under root using the same modifier conventions
 * as jquery-i18next (`[title]`, `[value]`, `[html]`, `[prepend]`, `[append]`, `;` multi-rules).
 *
 * @param {ParentNode} [root=document]
 */
export function localizeDOM(root = document) {
    const elements = root.querySelectorAll('[data-i18n]');
    for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        const rawSpec = el.getAttribute('data-i18n');
        if (!rawSpec) continue;

        let options = undefined;
        const optAttr = el.getAttribute('data-i18n-options');
        if (optAttr) {
            try {
                options = JSON.parse(optAttr);
            } catch (_) {}
        }

        const specs = rawSpec.split(';');
        for (let s = 0; s < specs.length; s++) {
            const spec = specs[s].trim();
            if (!spec) continue;

            const match = spec.match(/^\[([^\]]+)\](.+)$/);
            const attr = match ? match[1] : null;
            const key = match ? match[2] : spec;
            const text = t(key, options);

            if (!attr) {
                el.textContent = text;
            } else if (attr === 'html') {
                el.innerHTML = text;
            } else if (attr === 'prepend') {
                el.insertAdjacentText('afterbegin', text);
            } else if (attr === 'append') {
                el.insertAdjacentText('beforeend', text);
            } else if (attr === 'value') {
                el.value = text;
            } else {
                el.setAttribute(attr, text);
            }
        }
    }
}
