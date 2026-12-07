import LineChart from './chart.line';
import { t } from './i18n';
import { settings } from './settings';

const STORAGE_KEY = 'tups_live_ram';
const PERSIST_MAX = 30;
const PERSIST_TTL_MS = 900000; // 15 minutes

const RAM_COLORS = {
    light: ['rgba(0, 135, 22, 1)', 'rgba(2, 132, 199, 1)'],
    dark: ['rgba(52, 211, 153, 1)', 'rgba(56, 189, 248, 1)']
};

export default class ramChart {
    constructor(selector) {
        this.maxLength = 1000;
        this.dataR = [];
        this.dataR3 = [];

        this._restore();

        const initialTheme = settings.get('theme', 'light') === 'dark' ? 'dark' : 'light';
        const palette = RAM_COLORS[initialTheme];

        this.chart = new LineChart(selector, {
            height: 250,
            rangeMs: 300000,
            zoomable: true,
            yTitle: t('index.js.opchTitleRAM'),
            unit: ' KB',
            theme: initialTheme,
            series: [
                { name: t('index.js.opchTotalRam'), color: palette[0] },
                { name: t('index.js.opchRAMmaxFreeBlk'), color: palette[1] }
            ]
        });

        if (this.dataR.length > 0 || this.dataR3.length > 0) {
            this.chart.setSeries([this.dataR, this.dataR3]);
        }

        document.addEventListener('themeChange', e => {
            const theme = e.detail.theme === 'dark' ? 'dark' : 'light';
            this.chart.setSeriesColors(RAM_COLORS[theme]);
            this.chart.setTheme(theme);
        });
    }

    _restore() {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const cutoff = Date.now() - PERSIST_TTL_MS;
            if (Array.isArray(parsed?.r)) {
                this.dataR = parsed.r.filter(p => p && p.x >= cutoff);
            }
            if (Array.isArray(parsed?.r3)) {
                this.dataR3 = parsed.r3.filter(p => p && p.x >= cutoff);
            }
        } catch (_) {}
    }

    _persist() {
        try {
            sessionStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                    r: this.dataR.slice(-PERSIST_MAX),
                    r3: this.dataR3.slice(-PERSIST_MAX)
                })
            );
        } catch (_) {}
    }

    update(r, r3) {
        this.dataR.push(r);
        if (this.dataR.length > this.maxLength) {
            this.dataR.shift();
        }
        this.dataR3.push(r3);
        if (this.dataR3.length > this.maxLength) {
            this.dataR3.shift();
        }
        this._persist();
        this.chart.setSeries([this.dataR, this.dataR3]);
    }
}
