import { lineChartLightColors, lineChartDarkColors } from './chart.theme';
import { t } from './i18n';

/**
 * Convert an `rgb(...)` or `rgba(...)` CSS color string to `rgba(..., alpha)`
 */
function withAlpha(color, alpha) {
    const m = String(color).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (m) {
        return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})`;
    }
    return color;
}

/**
 * Zero-dependency HiDPI Canvas line chart engine replacing ApexCharts (~576 KB).
 * Features:
 *  - Monotone cubic spline interpolation (no overshoot) with subtle area gradient fill
 *  - Rolling time window (rangeMs) or auto-fit dataset bounds
 *  - Dynamic light/dark theme switching & clean empty state
 *  - Interactive legend toggling, desktop hover & mobile touch tooltips
 *  - Drag-to-zoom with visible Reset Zoom button & double-click reset
 *  - ResizeObserver redraw (handles hidden tabs becoming visible cleanly)
 */
export default class LineChart {
    constructor(containerEl, config = {}) {
        this.root = typeof containerEl === 'string' ? document.getElementById(containerEl) : containerEl;
        if (!this.root) return;

        this.height = config.height || 250;
        this.rangeMs = config.rangeMs || 0;
        this.zoomable = config.zoomable !== false;
        this.yTitle = config.yTitle || '';
        this.unit = config.unit || '';
        this.emptyText = config.emptyText || t('js.chartHasNoData');
        this.resetZoomLabel = config.resetZoomLabel || t('js.resetZoom');
        this.seriesMeta = Array.isArray(config.series) ? config.series : [];
        this.theme = config.theme === 'dark' ? 'dark' : 'light';

        this.seriesData = this.seriesMeta.map(() => []);
        this.hiddenSeries = new Set();
        this.zoomRange = null; // [minTs, maxTs] when user drags to zoom
        this.dragStartX = null;
        this.dragCurrentX = null;
        this.hoverX = null;
        this.plotRect = null;
        this.bounds = null;

        this._buildDOM();
        this._bindEvents();
        this.draw();
    }

    _buildDOM() {
        this.root.textContent = '';
        this.wrapper = document.createElement('div');
        this.wrapper.className = 'tups-chart';

        this.resetBtn = document.createElement('button');
        this.resetBtn.type = 'button';
        this.resetBtn.className = 'tups-chart-reset-btn hidden';
        this.resetBtn.textContent = this.resetZoomLabel;
        this.resetBtn.addEventListener('click', () => {
            this.zoomRange = null;
            this._syncResetButton();
            this.draw();
        });
        this.wrapper.appendChild(this.resetBtn);

        this.canvas = document.createElement('canvas');
        this.canvas.style.width = '100%';
        this.canvas.style.height = `${this.height}px`;
        this.canvas.style.display = 'block';
        this.wrapper.appendChild(this.canvas);

        this.legendEl = document.createElement('div');
        this.legendEl.className = 'tups-chart-legend';
        this.legendSwatches = [];
        this.legendValues = [];
        this.seriesMeta.forEach((meta, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tups-chart-legend-item';

            const swatch = document.createElement('span');
            swatch.className = 'tups-chart-swatch';
            swatch.style.backgroundColor = meta.color;
            this.legendSwatches.push(swatch);

            const label = document.createElement('span');
            label.textContent = meta.name;

            const value = document.createElement('span');
            value.className = 'tups-chart-legend-val';
            value.textContent = '—';
            this.legendValues.push(value);

            btn.appendChild(swatch);
            btn.appendChild(label);
            btn.appendChild(value);
            btn.addEventListener('click', () => {
                if (this.hiddenSeries.has(idx)) {
                    this.hiddenSeries.delete(idx);
                    btn.classList.remove('is-hidden');
                } else {
                    this.hiddenSeries.add(idx);
                    btn.classList.add('is-hidden');
                }
                this.draw();
            });
            this.legendEl.appendChild(btn);
        });
        this.wrapper.appendChild(this.legendEl);

        this.tooltipEl = document.createElement('div');
        this.tooltipEl.className = 'tups-chart-tooltip hidden';
        document.body.appendChild(this.tooltipEl);

        this.root.appendChild(this.wrapper);
    }

    _syncResetButton() {
        if (!this.resetBtn) return;
        this.resetBtn.classList.toggle('hidden', this.zoomRange === null);
    }

    _updateHoverAt(clientX, clientY, isTouch = false) {
        if (!this.plotRect || !this.bounds) return;
        const rect = this.canvas.getBoundingClientRect();
        const px = clientX - rect.left;
        const py = clientY - rect.top;

        if (
            px >= this.plotRect.left &&
            px <= this.plotRect.left + this.plotRect.width &&
            py >= this.plotRect.top &&
            py <= this.plotRect.top + this.plotRect.height
        ) {
            this.hoverX = px;
            this.draw();
            this._renderTooltip(clientX, clientY, px, isTouch);
        } else {
            this._clearHover();
        }
    }

    _bindEvents() {
        this._onMouseMove = e => {
            if (!this.plotRect || !this.bounds) return;
            const rect = this.canvas.getBoundingClientRect();
            const px = e.clientX - rect.left;

            if (this.dragStartX !== null && this.zoomable) {
                this.dragCurrentX = Math.max(
                    this.plotRect.left,
                    Math.min(px, this.plotRect.left + this.plotRect.width)
                );
                this.draw();
                return;
            }
            this._updateHoverAt(e.clientX, e.clientY, false);
        };

        this._onMouseLeave = () => {
            if (this.dragStartX !== null) {
                this.dragStartX = null;
                this.dragCurrentX = null;
            }
            this._clearHover();
        };

        this._onMouseDown = e => {
            if (!this.zoomable || e.button !== 0 || !this.plotRect) return;
            const rect = this.canvas.getBoundingClientRect();
            const px = e.clientX - rect.left;
            if (px >= this.plotRect.left && px <= this.plotRect.left + this.plotRect.width) {
                this.dragStartX = px;
                this.dragCurrentX = px;
                this.tooltipEl.classList.add('hidden');
            }
        };

        this._onMouseUp = () => {
            if (this.dragStartX === null || this.dragCurrentX === null || !this.plotRect || !this.bounds) {
                this.dragStartX = null;
                this.dragCurrentX = null;
                return;
            }
            const x0 = Math.min(this.dragStartX, this.dragCurrentX);
            const x1 = Math.max(this.dragStartX, this.dragCurrentX);
            this.dragStartX = null;
            this.dragCurrentX = null;

            // Require at least a 12px drag to avoid treating clicks as zooms
            if (x1 - x0 >= 12) {
                const { minX, maxX } = this.bounds;
                const span = maxX - minX;
                const t0 = minX + ((x0 - this.plotRect.left) / this.plotRect.width) * span;
                const t1 = minX + ((x1 - this.plotRect.left) / this.plotRect.width) * span;
                if (t1 - t0 >= 1000) {
                    this.zoomRange = [t0, t1];
                    this._syncResetButton();
                }
            }
            this.draw();
        };

        this._onDblClick = () => {
            if (this.zoomRange) {
                this.zoomRange = null;
                this._syncResetButton();
                this.draw();
            }
        };

        // Mobile touch tooltip support (passive listeners preserve vertical page scrolling)
        this._onTouch = e => {
            const touch = e.touches && e.touches[0];
            if (!touch) return;
            this._updateHoverAt(touch.clientX, touch.clientY, true);
        };
        this._onTouchEnd = () => {
            this._clearHover();
        };

        this.canvas.addEventListener('mousemove', this._onMouseMove);
        this.canvas.addEventListener('mouseleave', this._onMouseLeave);
        this.canvas.addEventListener('mousedown', this._onMouseDown);
        window.addEventListener('mouseup', this._onMouseUp);
        this.canvas.addEventListener('dblclick', this._onDblClick);
        this.canvas.addEventListener('touchstart', this._onTouch, { passive: true });
        this.canvas.addEventListener('touchmove', this._onTouch, { passive: true });
        this.canvas.addEventListener('touchend', this._onTouchEnd);
        this.canvas.addEventListener('touchcancel', this._onTouchEnd);

        if (typeof ResizeObserver !== 'undefined') {
            this._resizeObs = new ResizeObserver(() => this.draw());
            this._resizeObs.observe(this.wrapper);
        }
    }

    _clearHover() {
        if (this.hoverX !== null) {
            this.hoverX = null;
            this.draw();
        }
        this.tooltipEl.classList.add('hidden');
    }

    setTheme(theme) {
        this.theme = theme === 'dark' ? 'dark' : 'light';
        this.draw();
    }

    /**
     * Update series stroke/swatch colors (e.g., for dark/light theme contrast) and redraw.
     * @param {string[]} colors
     */
    setSeriesColors(colors) {
        if (!Array.isArray(colors)) return;
        colors.forEach((color, idx) => {
            if (!color || !this.seriesMeta[idx]) return;
            this.seriesMeta[idx].color = color;
            if (this.legendSwatches?.[idx]) {
                this.legendSwatches[idx].style.backgroundColor = color;
            }
        });
        this.draw();
    }

    setSeries(datasets) {
        this.seriesData = this.seriesMeta.map((_, idx) => {
            const raw = Array.isArray(datasets?.[idx]) ? datasets[idx] : [];
            return raw
                .filter(pt => pt && Number.isFinite(pt.x) && Number.isFinite(pt.y))
                .slice()
                .sort((a, b) => a.x - b.x);
        });
        // Reflect the most recent point value directly inside the legend
        this.seriesData.forEach((pts, idx) => {
            const valEl = this.legendValues?.[idx];
            if (!valEl) return;
            if (pts.length === 0) {
                valEl.textContent = '—';
                return;
            }
            const lastY = pts[pts.length - 1].y;
            const formatted = Number.isInteger(lastY) ? String(lastY) : lastY.toFixed(1);
            valEl.textContent = `${formatted}${this.unit || ''}`;
        });
        this.draw();
    }

    reset() {
        this.seriesData = this.seriesMeta.map(() => []);
        this.zoomRange = null;
        this._syncResetButton();
        this._clearHover();
        this.draw();
    }

    _hasAnyVisiblePoints() {
        for (let i = 0; i < this.seriesData.length; i++) {
            if (!this.hiddenSeries.has(i) && this.seriesData[i].length > 0) {
                return true;
            }
        }
        return false;
    }

    _computeBounds() {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;

        this.seriesData.forEach((pts, idx) => {
            if (this.hiddenSeries.has(idx)) return;
            for (let i = 0; i < pts.length; i++) {
                const { x, y } = pts[i];
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        });

        const now = Date.now();
        if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
            maxX = now;
            minX = now - (this.rangeMs > 0 ? this.rangeMs : 3600000);
        } else if (this.rangeMs > 0 && !this.zoomRange) {
            minX = Math.max(minX, maxX - this.rangeMs);
            if (maxX - minX < 10000) {
                minX = maxX - this.rangeMs;
            }
        } else if (minX === maxX) {
            minX -= 60000;
            maxX += 60000;
        }

        if (this.zoomRange) {
            [minX, maxX] = this.zoomRange;
            minY = Infinity;
            maxY = -Infinity;
            this.seriesData.forEach((pts, idx) => {
                if (this.hiddenSeries.has(idx)) return;
                for (let i = 0; i < pts.length; i++) {
                    if (pts[i].x >= minX && pts[i].x <= maxX) {
                        if (pts[i].y < minY) minY = pts[i].y;
                        if (pts[i].y > maxY) maxY = pts[i].y;
                    }
                }
            });
        }

        const nice = this._niceAxisBounds(minY, maxY, 5);
        this.yTickStep = nice.step;

        return { minX, maxX, minY: nice.minY, maxY: nice.maxY };
    }

    /**
     * Compute clean human-readable Y-axis bounds aligned to a 5-interval step.
     * @param {number} minVal
     * @param {number} maxVal
     * @param {number} tickCount
     * @returns {{minY: number, maxY: number, step: number}}
     */
    _niceAxisBounds(minVal, maxVal, tickCount = 5) {
        let lo = minVal;
        let hi = maxVal;
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
            return { minY: 0, maxY: 100, step: 20 };
        }
        if (lo === hi) {
            const pad = Math.max(1, Math.abs(lo) * 0.1);
            lo -= pad;
            hi += pad;
        }
        const steps = [1, 2, 2.5, 5, 10];
        let rawStep = (hi - lo) / tickCount;
        let mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
        let niceMin = 0;
        let step = 1;
        // Pick the smallest nice step whose 5 intervals span [lo, hi]
        for (let attempt = 0; attempt < 8; attempt++) {
            const norm = rawStep / mag;
            const mult = steps.find(s => norm <= s) || 10;
            step = mult * mag;
            niceMin = Math.floor(lo / step) * step;
            const niceMax = Math.ceil(hi / step) * step;
            if (Math.round((niceMax - niceMin) / step) <= tickCount) {
                return { minY: niceMin, maxY: niceMin + step * tickCount, step };
            }
            rawStep = step * 1.1;
            mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
        }
        return { minY: lo, maxY: hi, step: (hi - lo) / tickCount };
    }

    _formatXAxisLabel(ts, spanMs) {
        const d = new Date(ts);
        if (spanMs > 86400000) {
            return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        }
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    /**
     * Trace a smooth monotone cubic spline (Fritsch-Carlson) so curves never overshoot extrema
     */
    _traceMonotonePath(ctx, coords) {
        const n = coords.length;
        if (n === 0) return;
        ctx.beginPath();
        ctx.moveTo(coords[0].px, coords[0].py);
        if (n === 1) {
            ctx.arc(coords[0].px, coords[0].py, 2.5, 0, Math.PI * 2);
            return;
        }
        if (n === 2) {
            ctx.lineTo(coords[1].px, coords[1].py);
            return;
        }

        const dx = new Array(n - 1);
        const slopes = new Array(n - 1);
        for (let i = 0; i < n - 1; i++) {
            dx[i] = coords[i + 1].px - coords[i].px || 1e-6;
            slopes[i] = (coords[i + 1].py - coords[i].py) / dx[i];
        }

        const tangents = new Array(n);
        tangents[0] = slopes[0];
        tangents[n - 1] = slopes[n - 2];
        for (let i = 1; i < n - 1; i++) {
            if (slopes[i - 1] * slopes[i] <= 0) {
                tangents[i] = 0;
            } else {
                const w1 = 2 * dx[i] + dx[i - 1];
                const w2 = dx[i] + 2 * dx[i - 1];
                tangents[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
            }
        }

        for (let i = 0; i < n - 1; i++) {
            const h = dx[i] / 3;
            ctx.bezierCurveTo(
                coords[i].px + h,
                coords[i].py + tangents[i] * h,
                coords[i + 1].px - h,
                coords[i + 1].py - tangents[i + 1] * h,
                coords[i + 1].px,
                coords[i + 1].py
            );
        }
    }

    draw() {
        if (!this.canvas || !this.wrapper) return;
        const width = this.wrapper.clientWidth;
        if (width <= 0) return; // Tab is hidden; ResizeObserver will redraw when visible

        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(this.height * dpr);

        const ctx = this.canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, this.height);

        const theme = this.theme === 'dark' ? lineChartDarkColors : lineChartLightColors;
        const padLeft = this.yTitle ? 58 : 44;
        const padRight = 26;
        const padTop = 14;
        const padBottom = 28;
        const plotW = Math.max(40, width - padLeft - padRight);
        const plotH = Math.max(40, this.height - padTop - padBottom);
        this.plotRect = { left: padLeft, top: padTop, width: plotW, height: plotH };

        const bounds = this._computeBounds();
        this.bounds = bounds;
        const { minX, maxX, minY, maxY } = bounds;
        const spanX = maxX - minX || 1;
        const spanY = maxY - minY || 1;

        const xToPx = x => padLeft + ((x - minX) / spanX) * plotW;
        const yToPx = y => padTop + plotH - ((y - minY) / spanY) * plotH;

        // Horizontal grid & alternating row bands
        const yTicks = 5;
        ctx.font = '11px "Roboto Condensed", sans-serif';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < yTicks; i++) {
            const yTop = padTop + (plotH / yTicks) * i;
            const yBandH = plotH / yTicks;
            const bandColor = theme.gridRowColors[i % theme.gridRowColors.length];
            if (bandColor && bandColor !== 'transparent') {
                ctx.fillStyle = bandColor;
                ctx.fillRect(padLeft, yTop, plotW, yBandH);
            }
        }

        ctx.strokeStyle = theme.gridBorderColor;
        ctx.lineWidth = 1;
        for (let i = 0; i <= yTicks; i++) {
            const py = Math.round(padTop + (plotH / yTicks) * i) + 0.5;
            ctx.beginPath();
            ctx.moveTo(padLeft, py);
            ctx.lineTo(padLeft + plotW, py);
            ctx.stroke();

            const val = maxY - (spanY / yTicks) * i;
            const step = Number.isFinite(this.yTickStep) ? this.yTickStep : spanY / yTicks;
            const yLabel =
                Math.abs(val) < 1e-9
                    ? '0'
                    : step >= 1 && Math.abs(val - Math.round(val)) < 1e-6
                      ? String(Math.round(val))
                      : Math.abs(val) >= 100
                        ? val.toFixed(0)
                        : val.toFixed(1);
            ctx.fillStyle = theme.yaxis.labelColors;
            ctx.textAlign = 'right';
            ctx.fillText(yLabel, padLeft - 6, py);
        }

        // Vertical grid & X-axis labels
        const xTicks = Math.max(2, Math.min(6, Math.floor(plotW / 110)));
        ctx.textBaseline = 'top';
        for (let i = 0; i <= xTicks; i++) {
            const px = Math.round(padLeft + (plotW / xTicks) * i) + 0.5;
            ctx.strokeStyle = theme.gridBorderColor;
            ctx.beginPath();
            ctx.moveTo(px, padTop);
            ctx.lineTo(px, padTop + plotH);
            ctx.stroke();

            const ts = minX + (spanX / xTicks) * i;
            ctx.fillStyle = theme.xaxis.labelColors;
            ctx.textAlign = i === 0 ? 'left' : i === xTicks ? 'right' : 'center';
            const labelX = i === 0 ? padLeft : i === xTicks ? padLeft + plotW : px;
            ctx.fillText(this._formatXAxisLabel(ts, spanX), labelX, padTop + plotH + 6);
        }

        // Axis borders
        ctx.strokeStyle = theme.yaxis.axisBorderColor;
        ctx.beginPath();
        ctx.moveTo(padLeft + 0.5, padTop);
        ctx.lineTo(padLeft + 0.5, padTop + plotH);
        ctx.stroke();

        ctx.strokeStyle = theme.xaxis.axisBorderColor;
        ctx.beginPath();
        ctx.moveTo(padLeft, padTop + plotH + 0.5);
        ctx.lineTo(padLeft + plotW, padTop + plotH + 0.5);
        ctx.stroke();

        // Rotated Y-axis title
        if (this.yTitle) {
            ctx.save();
            ctx.fillStyle = theme.yaxis.titleColor;
            ctx.font = 'bold 11px "Roboto Condensed", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.translate(12, padTop + plotH / 2);
            ctx.rotate(-Math.PI / 2);
            ctx.fillText(this.yTitle, 0, 0);
            ctx.restore();
        }

        // Clean empty-state prompt when no data points are available yet
        if (!this._hasAnyVisiblePoints()) {
            ctx.save();
            ctx.fillStyle = theme.yaxis.labelColors;
            ctx.globalAlpha = 0.65;
            ctx.font = '13px "Roboto Condensed", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(this.emptyText, padLeft + plotW / 2, padTop + plotH / 2);
            ctx.restore();
            return;
        }

        // Clip plotted series strictly to plot rectangle
        ctx.save();
        ctx.beginPath();
        ctx.rect(padLeft, padTop, plotW, plotH);
        ctx.clip();

        this.seriesData.forEach((pts, idx) => {
            if (this.hiddenSeries.has(idx) || pts.length === 0) return;
            const visible = pts.filter(p => p.x >= minX - spanX * 0.1 && p.x <= maxX + spanX * 0.1);
            if (visible.length === 0) return;

            const coords = visible.map(p => ({ px: xToPx(p.x), py: yToPx(p.y) }));
            const color = this.seriesMeta[idx]?.color || '#7c3aed';

            // Subtle vertical area gradient fill beneath curve
            if (coords.length >= 2) {
                ctx.save();
                this._traceMonotonePath(ctx, coords);
                ctx.lineTo(coords[coords.length - 1].px, padTop + plotH);
                ctx.lineTo(coords[0].px, padTop + plotH);
                ctx.closePath();
                const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
                grad.addColorStop(0, withAlpha(color, 0.18));
                grad.addColorStop(1, withAlpha(color, 0));
                ctx.fillStyle = grad;
                ctx.fill();
                ctx.restore();
            }

            // Stroke curve
            ctx.save();
            if (idx === 0) {
                ctx.shadowColor = 'rgba(0, 0, 0, 0.12)';
                ctx.shadowBlur = 4;
                ctx.shadowOffsetY = 2;
            }
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.5;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            this._traceMonotonePath(ctx, coords);
            ctx.stroke();
            ctx.restore();
        });

        // Drag-zoom selection highlight
        if (this.dragStartX !== null && this.dragCurrentX !== null) {
            const zx = Math.min(this.dragStartX, this.dragCurrentX);
            const zw = Math.abs(this.dragCurrentX - this.dragStartX);
            ctx.fillStyle = 'rgba(132, 61, 255, 0.18)';
            ctx.fillRect(zx, padTop, zw, plotH);
        }

        // Hover crosshair + nearest-point markers
        if (this.hoverX !== null) {
            const cx = Math.round(this.hoverX) + 0.5;
            ctx.strokeStyle = theme.xaxis.crosshairsStrokeColor;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(cx, padTop);
            ctx.lineTo(cx, padTop + plotH);
            ctx.stroke();
            ctx.setLineDash([]);

            const hoverTs = minX + ((this.hoverX - padLeft) / plotW) * spanX;
            this.seriesData.forEach((pts, idx) => {
                if (this.hiddenSeries.has(idx) || pts.length === 0) return;
                const nearest = this._findNearest(pts, hoverTs);
                if (!nearest) return;
                const px = xToPx(nearest.x);
                const py = yToPx(nearest.y);
                ctx.fillStyle = this.seriesMeta[idx]?.color || '#7c3aed';
                ctx.beginPath();
                ctx.arc(px, py, 4.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            });
        }

        ctx.restore();
    }

    _findNearest(pts, targetX) {
        if (!pts || pts.length === 0) return null;
        let lo = 0;
        let hi = pts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (pts[mid].x < targetX) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0 && Math.abs(pts[lo - 1].x - targetX) < Math.abs(pts[lo].x - targetX)) {
            return pts[lo - 1];
        }
        return pts[lo];
    }

    _renderTooltip(clientX, clientY, px, isTouch = false) {
        if (!this.plotRect || !this.bounds) return;
        const { minX, maxX } = this.bounds;
        const hoverTs = minX + ((px - this.plotRect.left) / this.plotRect.width) * (maxX - minX);

        let refTs = null;
        const rows = [];
        this.seriesData.forEach((pts, idx) => {
            if (this.hiddenSeries.has(idx) || pts.length === 0) return;
            const nearest = this._findNearest(pts, hoverTs);
            if (!nearest) return;
            if (refTs === null) refTs = nearest.x;
            rows.push({
                name: this.seriesMeta[idx]?.name || '',
                color: this.seriesMeta[idx]?.color || '#7c3aed',
                value: nearest.y
            });
        });

        if (rows.length === 0) {
            this.tooltipEl.classList.add('hidden');
            return;
        }

        this.tooltipEl.textContent = '';
        const header = document.createElement('div');
        header.className = 'tups-chart-tooltip-hdr';
        header.textContent = new Date(refTs).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        this.tooltipEl.appendChild(header);

        rows.forEach(r => {
            const row = document.createElement('div');
            row.className = 'tups-chart-tooltip-row';

            const dot = document.createElement('span');
            dot.className = 'tups-chart-swatch';
            dot.style.backgroundColor = r.color;

            const lbl = document.createElement('span');
            lbl.textContent = `${r.name}: `;

            const val = document.createElement('strong');
            val.textContent = `${Number(r.value).toFixed(2)}${this.unit}`;

            row.appendChild(dot);
            row.appendChild(lbl);
            row.appendChild(val);
            this.tooltipEl.appendChild(row);
        });

        this.tooltipEl.classList.remove('hidden');
        const tr = this.tooltipEl.getBoundingClientRect();
        const left = isTouch
            ? Math.max(8, Math.min(clientX - tr.width / 2, window.innerWidth - tr.width - 8))
            : Math.min(clientX + 14, window.innerWidth - tr.width - 8);
        const top = isTouch
            ? Math.max(8, clientY - tr.height - 20)
            : Math.max(8, Math.min(clientY - tr.height / 2, window.innerHeight - tr.height - 8));
        this.tooltipEl.style.left = `${Math.round(left)}px`;
        this.tooltipEl.style.top = `${Math.round(top)}px`;
    }

    destroy() {
        this._resizeObs?.disconnect();
        this.canvas?.removeEventListener('mousemove', this._onMouseMove);
        this.canvas?.removeEventListener('mouseleave', this._onMouseLeave);
        this.canvas?.removeEventListener('mousedown', this._onMouseDown);
        window.removeEventListener('mouseup', this._onMouseUp);
        this.canvas?.removeEventListener('dblclick', this._onDblClick);
        this.canvas?.removeEventListener('touchstart', this._onTouch);
        this.canvas?.removeEventListener('touchmove', this._onTouch);
        this.canvas?.removeEventListener('touchend', this._onTouchEnd);
        this.canvas?.removeEventListener('touchcancel', this._onTouchEnd);
        this.tooltipEl?.remove();
    }
}
