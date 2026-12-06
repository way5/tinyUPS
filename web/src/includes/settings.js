/**
 * Persistent UI settings wrapper over localStorage with safe JSON parsing
 * so corrupted storage never breaks application boot.
 */
class Settings {
    constructor() {
        this.themeChangeEvent = new CustomEvent('themeChange', {
            detail: { theme: 'light' }
        });
        this.displayMode();
    }

    displayMode(toggle = false) {
        let hasStoredTheme = false;
        try {
            hasStoredTheme = localStorage.getItem('tinyUPS') !== null;
        } catch (_) {}

        let theme = this.get('theme', 'light');
        const prefersDark =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;

        if (theme === 'dark' || (!hasStoredTheme && prefersDark)) {
            theme = toggle ? 'light' : 'dark';
        } else {
            theme = toggle ? 'dark' : 'light';
        }

        document.documentElement.classList.toggle('dark', theme === 'dark');
        this.set('theme', theme);
        this.themeChangeEvent.detail.theme = theme;
        document.dispatchEvent(this.themeChangeEvent);
    }

    get(what, byDefault = null) {
        try {
            const raw = localStorage.getItem('tinyUPS');
            if (!raw) return byDefault;
            const sett = JSON.parse(raw);
            if (sett && typeof sett === 'object' && sett[what] !== undefined) {
                return sett[what];
            }
        } catch (_) {
            // Fall through to default if localStorage is blocked or corrupted
        }
        return byDefault;
    }

    set(what, value) {
        try {
            const raw = localStorage.getItem('tinyUPS');
            const sett = raw ? JSON.parse(raw) : {};
            const next = sett && typeof sett === 'object' ? { ...sett, [what]: value } : { [what]: value };
            localStorage.setItem('tinyUPS', JSON.stringify(next));
        } catch (_) {}
    }
}

export const settings = new Settings();
window.settings = settings;
export default settings;
