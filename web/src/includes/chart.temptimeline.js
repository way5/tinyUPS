import LineChart from './chart.line';
import { t } from './i18n';
import { settings } from './settings';

export default class tempTimelineChart {
    constructor(selector) {
        this.chart = new LineChart(selector, {
            height: 300,
            rangeMs: 0,
            zoomable: true,
            yTitle: t('index.js.opchTitleTemp'),
            unit: '°C',
            theme: settings.get('theme', 'light'),
            series: [
                { name: t('index.js.opchDeviceTemp'), color: 'rgba(245, 109, 4, 1)' },
                { name: t('index.js.opchBatteryTemp'), color: 'rgba(225, 3, 40, 1)' }
            ]
        });

        document.addEventListener('themeChange', e => {
            this.chart.setTheme(e.detail.theme);
        });
    }

    dataset(st = [], bt = []) {
        this.chart.setSeries([st, bt]);
    }

    reset() {
        this.chart.reset();
    }
}
