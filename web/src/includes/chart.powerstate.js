import { heatmapChartLightColors, heatmapChartDarkColors } from './chart.theme';
import { secondsToHRts, outputStatusToString } from './helpers.js';
import { t } from './i18n';
import { settings } from './settings';

const MONTH_KEYS = [
    'months.jan', 'months.feb', 'months.mar', 'months.apr',
    'months.may', 'months.jun', 'months.jul', 'months.aug',
    'months.sep', 'months.oct', 'months.nov', 'months.dec'
];

const SEVERITY_RANGES = [
    { min: 0, max: 0, key: 'index.js.severityNone', color: 'rgb(21, 128, 61)' },
    { min: 1, max: 1, key: 'index.js.severityLow', color: 'rgb(197, 255, 38)' },
    { min: 2, max: 3, key: 'index.js.severityMedium', color: 'rgb(255, 169, 41)' },
    { min: 4, max: 9, key: 'index.js.severityHigh', color: 'rgb(255, 54, 36)' },
    { min: 10, max: Infinity, key: 'index.js.severityExtreme', color: 'rgb(88, 0, 0)' }
];

function colorForCount(count) {
    for (let i = 0; i < SEVERITY_RANGES.length; i++) {
        if (count >= SEVERITY_RANGES[i].min && count <= SEVERITY_RANGES[i].max) {
            return SEVERITY_RANGES[i].color;
        }
    }
    return SEVERITY_RANGES[0].color;
}

/**
 * Zero-dependency 12x31 calendar heatmap replacing ApexCharts heatmap.
 * Renders safe DOM nodes (no innerHTML concatenation) with a single shared floating tooltip.
 */
export default class powerStateChart {
    constructor(selector) {
        this.root = typeof selector === 'string' ? document.getElementById(selector) : selector;
        this.data = [];
        this.theme = settings.get('theme', 'light');
        if (!this.root) return;

        this.tooltipEl = document.createElement('div');
        this.tooltipEl.className = 'power-outage-tooltip hidden';
        this.tooltipEl.style.position = 'fixed';
        this.tooltipEl.style.zIndex = '10000';
        this.tooltipEl.style.pointerEvents = 'none';
        document.body.appendChild(this.tooltipEl);

        this._activeCell = null;
        this._hideTooltip = () => {
            this._activeCell = null;
            this.tooltipEl.classList.add('hidden');
        };
        window.addEventListener('scroll', this._hideTooltip, { passive: true });
        document.addEventListener('click', e => {
            if (!this.root.contains(e.target)) {
                this._hideTooltip();
            }
        });

        this._renderGrid();
    }

    update(theme) {
        this.theme = theme === 'dark' ? 'dark' : 'light';
        this._renderGrid();
    }

    dataset(d = []) {
        this.data = Array.isArray(d) ? d : [];
        this._renderGrid();
    }

    reset() {
        this.data = [];
        this._hideTooltip();
        this._renderGrid();
    }

    _showTooltip(cellEl, cellData) {
        this.tooltipEl.textContent = '';

        const h5 = document.createElement('h5');
        h5.textContent = cellData.t || '';
        this.tooltipEl.appendChild(h5);

        const events = Array.isArray(cellData.e) ? cellData.e : [];
        if (events.length === 0) {
            const p = document.createElement('p');
            p.textContent = t('index.js.severityNone');
            this.tooltipEl.appendChild(p);
        } else {
            events.forEach(ev => {
                const powerEv = ev[0];
                if (powerEv && typeof powerEv.x === 'number') {
                    const startTime = new Date(powerEv.x);
                    const pStart = document.createElement('p');
                    pStart.textContent = `${t('index.js.powerOutageDetected')}: ${startTime.toLocaleTimeString()}`;
                    this.tooltipEl.appendChild(pStart);

                    const pDur = document.createElement('p');
                    pDur.textContent = ` - ${t('index.js.powerOutageDuration')}: ${secondsToHRts(powerEv.d)}`;
                    this.tooltipEl.appendChild(pDur);

                    if (Array.isArray(powerEv.prg) && powerEv.prg.length > 0) {
                        const pPrg = document.createElement('p');
                        pPrg.textContent = ` - ${t('index.js.powerOutageUPSPrg')}:`;
                        this.tooltipEl.appendChild(pPrg);

                        const ul = document.createElement('ul');
                        powerEv.prg.forEach(v => {
                            const li = document.createElement('li');
                            const tm = new Date(v[0]);
                            li.textContent = `${outputStatusToString(v[1])} (${tm.toLocaleTimeString()})`;
                            ul.appendChild(li);
                        });
                        this.tooltipEl.appendChild(ul);
                    }

                    const pEnd = document.createElement('p');
                    pEnd.textContent = `${t('index.js.powerOutageEnded')}: ${new Date(powerEv.x + powerEv.d * 1000).toLocaleTimeString()}`;
                    this.tooltipEl.appendChild(pEnd);
                }

                const battEv = ev[1];
                if (battEv && typeof battEv.x === 'number') {
                    const pBatt = document.createElement('p');
                    pBatt.appendChild(document.createTextNode(`${t('index.js.batteryStatusChanged')} `));
                    const b = document.createElement('b');
                    b.textContent = String(battEv.e || '');
                    pBatt.appendChild(b);
                    pBatt.appendChild(
                        document.createTextNode(` ${t('index.js.batteryStatusSince')}: ${new Date(battEv.x).toLocaleTimeString()}`)
                    );
                    this.tooltipEl.appendChild(pBatt);
                }
            });
        }

        this.tooltipEl.classList.remove('hidden');
        const cellRect = cellEl.getBoundingClientRect();
        const ttRect = this.tooltipEl.getBoundingClientRect();
        const left = Math.max(8, Math.min(cellRect.left + cellRect.width / 2 - ttRect.width / 2, window.innerWidth - ttRect.width - 8));
        const top = cellRect.top - ttRect.height - 8 >= 8
            ? cellRect.top - ttRect.height - 8
            : Math.min(cellRect.bottom + 8, window.innerHeight - ttRect.height - 8);
        this.tooltipEl.style.left = `${Math.round(left)}px`;
        this.tooltipEl.style.top = `${Math.round(top)}px`;
    }

    _renderGrid() {
        if (!this.root) return;
        this.root.textContent = '';

        const chartTheme = this.theme === 'dark' ? heatmapChartDarkColors : heatmapChartLightColors;
        const container = document.createElement('div');
        container.className = 'tups-heatmap';

        // Severity legend bar
        const legend = document.createElement('div');
        legend.className = 'tups-heatmap-legend';
        legend.style.color = chartTheme.labelColors;
        SEVERITY_RANGES.forEach(range => {
            const item = document.createElement('span');
            item.className = 'tups-heatmap-legend-item';
            const dot = document.createElement('span');
            dot.className = 'tups-chart-swatch';
            dot.style.backgroundColor = range.color;
            const lbl = document.createElement('span');
            lbl.textContent = t(range.key);
            item.appendChild(dot);
            item.appendChild(lbl);
            legend.appendChild(item);
        });
        container.appendChild(legend);

        // Scrollable 12x31 matrix
        const scroller = document.createElement('div');
        scroller.className = 'tups-heatmap-scroll';

        const grid = document.createElement('div');
        grid.className = 'tups-heatmap-grid';

        const now = new Date();
        const todayM = now.getMonth();
        const todayD = now.getDate() - 1;
        const subtleBorder = this.theme === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)';

        for (let m = 0; m < 12; m++) {
            const monthLabel = document.createElement('div');
            monthLabel.className = 'tups-heatmap-month';
            monthLabel.style.color = chartTheme.yaxis.labelColors;
            monthLabel.textContent = t(MONTH_KEYS[m]);
            grid.appendChild(monthLabel);

            const monthRow = Array.isArray(this.data[m]) ? this.data[m] : null;
            for (let d = 0; d < 31; d++) {
                const cellData = monthRow?.[d];
                if (!cellData && monthRow) {
                    // Day does not exist in this month (e.g., Feb 29-31)
                    const spacer = document.createElement('div');
                    spacer.className = 'tups-heatmap-spacer';
                    grid.appendChild(spacer);
                    continue;
                }

                const count = cellData ? Number(cellData.y) || 0 : 0;
                const cell = document.createElement('button');
                cell.type = 'button';
                cell.className = 'tups-heatmap-cell';
                if (m === todayM && d === todayD) {
                    cell.classList.add('is-today');
                } else if (m > todayM || (m === todayM && d > todayD)) {
                    cell.classList.add('is-future');
                }
                cell.style.backgroundColor = colorForCount(count);
                cell.style.borderColor = subtleBorder;
                const fallbackLabel = `${t(MONTH_KEYS[m])} ${d + 1}`;
                const info = cellData || { t: fallbackLabel, y: 0, e: [] };
                cell.setAttribute('aria-label', info.t || fallbackLabel);

                cell.addEventListener('mouseenter', () => {
                    this._activeCell = cell;
                    this._showTooltip(cell, info);
                });
                cell.addEventListener('focus', () => {
                    this._activeCell = cell;
                    this._showTooltip(cell, info);
                });
                cell.addEventListener('click', e => {
                    e.stopPropagation();
                    if (this._activeCell === cell && !this.tooltipEl.classList.contains('hidden')) {
                        this._hideTooltip();
                    } else {
                        this._activeCell = cell;
                        this._showTooltip(cell, info);
                    }
                });
                cell.addEventListener('mouseleave', this._hideTooltip);
                cell.addEventListener('blur', this._hideTooltip);
                grid.appendChild(cell);
            }
        }

        // Day-of-month header/footer axis (1..31)
        const corner = document.createElement('div');
        grid.appendChild(corner);
        for (let d = 1; d <= 31; d++) {
            const dayLbl = document.createElement('div');
            dayLbl.className = 'tups-heatmap-day';
            dayLbl.style.color = chartTheme.xaxis.labelColors;
            dayLbl.textContent = String(d);
            grid.appendChild(dayLbl);
        }

        scroller.appendChild(grid);
        container.appendChild(scroller);
        this.root.appendChild(container);
    }
}
