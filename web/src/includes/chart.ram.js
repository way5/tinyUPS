import LineChart from './chart.line';
import { t } from './i18n';
import { settings } from './settings';

const STORAGE_KEY = 'tups_live_ram';
const PERSIST_MAX = 30;
const PERSIST_TTL_MS = 900000; // 15 minutes

export default class ramChart {
    constructor(selector) {
        this.maxLength = 1000;
        this.dataR = [];
        this.dataR3 = [];

        this._restore();

        this.chart = new LineChart(selector, {
            height: 250,
            rangeMs: 300000,
            zoomable: true,
            yTitle: t('index.js.opchTitleRAM'),
            unit: ' KB',
            theme: settings.get('theme', 'light'),
            series: [
                { name: t('index.js.opchTotalRam'), color: 'rgba(0, 135, 22, 1)' },
                { name: t('index.js.opchRAMmaxFreeBlk'), color: 'rgba(1, 168, 29, 1)' }
            ]
        });

        if (this.dataR.length > 0 || this.dataR3.length > 0) {
            this.chart.setSeries([this.dataR, this.dataR3]);
        }

        document.addEventListener('themeChange', e => {
            this.chart.setTheme(e.detail.theme);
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
