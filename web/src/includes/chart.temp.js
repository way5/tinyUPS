import LineChart from './chart.line';
import { t } from './i18n';
import { settings } from './settings';

const STORAGE_KEY = 'tups_live_tmp';
const PERSIST_MAX = 30;
const PERSIST_TTL_MS = 900000; // 15 minutes

export default class tempChart {
    constructor(selector) {
        this.maxLength = 1000;
        this.dataSt = [];
        this.dataBt = [];

        this._restore();

        this.chart = new LineChart(selector, {
            height: 250,
            rangeMs: 300000,
            zoomable: true,
            yTitle: t('index.js.opchTitleTemp'),
            unit: '°C',
            theme: settings.get('theme', 'light'),
            series: [
                { name: t('index.js.opchDeviceTemp'), color: 'rgba(245, 109, 4, 1)' },
                { name: t('index.js.opchBatteryTemp'), color: 'rgba(225, 3, 40, 1)' }
            ]
        });

        if (this.dataSt.length > 0 || this.dataBt.length > 0) {
            this.chart.setSeries([this.dataSt, this.dataBt]);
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
            if (Array.isArray(parsed?.st)) {
                this.dataSt = parsed.st.filter(p => p && p.x >= cutoff);
            }
            if (Array.isArray(parsed?.bt)) {
                this.dataBt = parsed.bt.filter(p => p && p.x >= cutoff);
            }
        } catch (_) {}
    }

    _persist() {
        try {
            sessionStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                    st: this.dataSt.slice(-PERSIST_MAX),
                    bt: this.dataBt.slice(-PERSIST_MAX)
                })
            );
        } catch (_) {}
    }

    update(st, bt) {
        this.dataSt.push(st);
        if (this.dataSt.length > this.maxLength) {
            this.dataSt.shift();
        }
        this.dataBt.push(bt);
        if (this.dataBt.length > this.maxLength) {
            this.dataBt.shift();
        }
        this._persist();
        this.chart.setSeries([this.dataSt, this.dataBt]);
    }
}
