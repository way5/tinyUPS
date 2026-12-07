import './index.scss';
import {
    outputStatusToString,
    secondsToHRts,
    batteryDiagStatusToString,
    batteryStatusToString,
    daysInMonth
} from './includes/helpers.js';
import { tinyUPS, ohSnap, $restURL, t, apiRequest, isNonEmptyResponse } from './common.js';
import tempChart from './includes/chart.temp.js';
import ramChart from './includes/chart.ram.js';
import tempTimelineChart from './includes/chart.temptimeline.js';
import powerStateChart from './includes/chart.powerstate.js';
import logArea, { containerScrollBottom } from './includes/log.area.js';
import { LOG_VARIANTS } from './includes/log.highlighter.js';
import Tooltip from './includes/tooltip.js';
import Dropdown from './includes/dropdown.js';
import Modal from './includes/modal.js';

// Static callback map replacing unsafe dynamic `new Function(cb)` evaluation
const FLATNAV_CALLBACKS = {
    scrollBottom: panel => {
        const logEl = panel?.querySelector('.logdata');
        containerScrollBottom(logEl);
    }
};

Object.assign(tinyUPS, {
    logsys: null,
    logsnmp: null,
    dashboardData: {},
    scanResult: null,
    tctChartData: [],
    pwstChartData: [],
    refreshLogsIntl: 30000,
    refreshDashIntl: 15000,
    refreshtempChartIntl: 10000,
    resetCountdown: 15000,
    updateCountdown: 10000,
    charts: {},
    _pollTimers: {},
    _pollActive: true,
    _logsAutoRefresh: false,
    // Hidden tabs are lazy-loaded on first open so dashboard boot only issues 3 requests
    _loadedTabs: { pwmx: false, dtch: false, logsnmp: false },

    isHomeActive: function () {
        return window.location.hash === '#home' || window.location.hash === '';
    },

    /**
     * Visibility-aware self-scheduling poller: waits for each request to settle
     * before scheduling the next tick so slow ESP32 responses never pile up.
     */
    schedulePoller: function (key, intervalMs, fn) {
        if (this._pollTimers[key]) {
            clearTimeout(this._pollTimers[key]);
            this._pollTimers[key] = null;
        }
        if (!this._pollActive) return;

        this._pollTimers[key] = setTimeout(async () => {
            if (!this._pollActive) return;
            if (!document.hidden && this.isHomeActive()) {
                try {
                    await fn();
                } catch (_) {}
            }
            if (this._pollActive && (key !== 'logarf' || this._logsAutoRefresh)) {
                this.schedulePoller(key, intervalMs, fn);
            }
        }, intervalMs);
    },

    killPollers: function () {
        this._pollActive = false;
        this.cancelSurvey();
        Object.keys(this._pollTimers).forEach(k => {
            clearTimeout(this._pollTimers[k]);
            this._pollTimers[k] = null;
        });
    },

    initPage: function () {
        const self = this;

        // Restore active page section from URL hash
        const lhash = window.location.hash;
        if (lhash !== '') {
            document.querySelectorAll('.sidebar li.item > a').forEach(a => {
                a.classList.toggle('active', a.getAttribute('href') === lhash);
            });
            document.querySelectorAll('div.pagecontainer').forEach(container => {
                const match = container.id === lhash.slice(1);
                container.classList.toggle('hidden', !match);
                container.classList.toggle('grid', match);
            });
        }

        // Cooling toggle
        document.querySelectorAll('.cooler-switch-onoff').forEach(el => {
            el.addEventListener('click', () => self.toggleCooling());
        });

        this.initSidebar();

        // Hide menus on mouseleave
        document.querySelectorAll('menu').forEach(menu => {
            menu.addEventListener('mouseleave', () => menu.classList.add('hidden'));
        });

        // Configuration tabs
        document.querySelectorAll('.tabselector').forEach(ts => {
            const tabs = ts.querySelectorAll('a.tab');
            const contents = ts.querySelectorAll('.tab-conts');
            tabs.forEach(tab => {
                tab.addEventListener('click', e => {
                    e.preventDefault();
                    const tgt = tab.getAttribute('href');
                    tab.parentElement?.querySelectorAll('a.tab').forEach(tEl => tEl.classList.remove('active'));
                    tab.classList.add('active');
                    contents.forEach(c => {
                        c.classList.toggle('hidden', c.id !== tgt);
                    });
                });
            });
        });

        // Flatnav sub-tabs (charts and logs)
        document.querySelectorAll('.flatnav').forEach(nav => {
            const links = nav.querySelectorAll('a');
            links.forEach(link => {
                link.addEventListener('click', e => {
                    e.preventDefault();
                    const targetSelector = link.getAttribute('href');
                    links.forEach(other => {
                        other.classList.remove('active');
                        const otherPanel = document.querySelector(other.getAttribute('href'));
                        otherPanel?.classList.add('hidden');
                    });
                    link.classList.add('active');
                    const panel = targetSelector ? document.querySelector(targetSelector) : null;
                    panel?.classList.remove('hidden');

                    const cbName = link.getAttribute('data-click-callback');
                    if (cbName && typeof FLATNAV_CALLBACKS[cbName] === 'function') {
                        FLATNAV_CALLBACKS[cbName](panel);
                    }

                    // Lazy-load hidden chart/log panels on first tab activation
                    if (targetSelector === '#pwmx' && !self._loadedTabs.pwmx) {
                        self._loadedTabs.pwmx = true;
                        self.pwstChartDataReload();
                    } else if (targetSelector === '#dtch' && !self._loadedTabs.dtch) {
                        self._loadedTabs.dtch = true;
                        self.tctChartDataReload();
                    } else if (targetSelector === '#logsnmp' && !self._loadedTabs.logsnmp) {
                        self._loadedTabs.logsnmp = true;
                        self.logsnmp?.reload(err => self.handleErrorResponse(err));
                    }
                });
            });
        });

        // Logs
        this.logsys = new logArea(document.getElementById('logsys'));
        this.logsnmp = new logArea(document.getElementById('logsnmp'));

        // Initialize charts before staggered boot requests populate them
        this.initCharts();

        // Staggered boot loader: fetches only immediately visible dashboard data (3 requests)
        const loadDashboardView = async () => {
            await self.getDashData();
            await self.opchChartDataReload();
            await self.logsys.reload(err => self.handleErrorResponse(err));
        };

        const loadConfigView = async () => {
            await self.getCfg();
            await self.getSurvey();
        };

        window.addEventListener('hashchange', () => {
            if (window.location.hash === '#conf') {
                loadConfigView();
            } else {
                loadDashboardView();
            }
        });

        // Trigger initial route load
        if (window.location.hash === '#conf') {
            loadConfigView();
        } else {
            loadDashboardView();
        }

        // SSID selector
        const ssidSelect = document.querySelector('select[name="ssid"]');
        ssidSelect?.addEventListener('change', () => {
            const ssidKeyInput = document.querySelector('input[name="ssidkey"]');
            if (!ssidKeyInput) return;
            const defaultVal = ssidSelect.dataset.defaultValue || '';
            if (ssidSelect.value !== defaultVal) {
                ssidKeyInput.value = '';
                ssidKeyInput.focus();
            } else {
                ssidKeyInput.value = ssidKeyInput.dataset.defaultValue || '';
            }
        });

        // Config forms
        document.querySelector('input[name="configsys"]')?.addEventListener('click', e => {
            e.preventDefault();
            self.setSysCfg();
        });
        document.querySelector('input[name="configsnmp"]')?.addEventListener('click', e => {
            e.preventDefault();
            self.setSNMPCfg();
        });
        document.querySelector('input[name="configsec"]')?.addEventListener('click', e => {
            e.preventDefault();
            self.setSecCfg();
        });

        // OTA Firmware / Filesystem file inputs (guard against cancelled file picker)
        const bindOtaInput = (name, wrongKey) => {
            const input = document.querySelector(`input[name="${name}"]`);
            input?.addEventListener('change', function (e) {
                e.preventDefault();
                if (!this.files || this.files.length === 0) return;
                if (this.files[0].name !== this.accept) {
                    ohSnap(t(wrongKey), self.warn);
                    this.value = '';
                    return;
                }
                self.killPollers();
                self.sendUpdate(this);
            });
        };
        bindOtaInput('firmware', 'index.js.updateWrongFirmware');
        bindOtaInput('filesystem', 'index.js.updateWrongFilesystem');

        document.getElementById('genserial')?.addEventListener('click', e => {
            e.preventDefault();
            self.doGenerateSerial();
        });

        // Auto-refresh logs toggle & log toolbar (view switcher, warn filter, copy)
        const logToggle = document.getElementById('log-aref-tg');
        logToggle?.addEventListener('change', () => {
            const enabled = logToggle.checked;
            self.setRefreshLogs(enabled);
            window.settings.set('logarf', enabled);
        });
        const refreshLogsSettingValue = window.settings.get('logarf', false);
        if (logToggle) {
            logToggle.checked = refreshLogsSettingValue === true;
        }
        if (refreshLogsSettingValue === true) {
            this.setRefreshLogs(true);
        }

        const savedVariant = window.settings.get('logVariant', 'terminal');
        const activeVariant = LOG_VARIANTS.includes(savedVariant) ? savedVariant : 'terminal';
        if (savedVariant !== activeVariant) {
            window.settings.set('logVariant', activeVariant);
        }
        document.querySelectorAll('[data-log-variant-btn]').forEach(btn => {
            const variant = btn.getAttribute('data-log-variant-btn');
            btn.classList.toggle('is-active', variant === activeVariant);
            btn.addEventListener('click', () => {
                if (variant) self.setLogVariant(variant);
            });
        });

        const logFilterBtn = document.getElementById('log-filter-warn');
        const syncFilterBtn = filter => {
            const isWarn = filter === 'warn';
            logFilterBtn?.classList.toggle('is-active', isWarn);
            logFilterBtn?.setAttribute('aria-pressed', isWarn ? 'true' : 'false');
        };
        syncFilterBtn(window.settings.get('logFilter', 'all'));
        logFilterBtn?.addEventListener('click', () => {
            const next = window.settings.get('logFilter', 'all') === 'warn' ? 'all' : 'warn';
            window.settings.set('logFilter', next);
            syncFilterBtn(next);
            self.logsys?.setFilter(next);
            self.logsnmp?.setFilter(next);
        });

        document.getElementById('log-copy-btn')?.addEventListener('click', () => {
            const snmpActive = !document.getElementById('logsnmp')?.classList.contains('hidden');
            const raw = snmpActive ? self.logsnmp?.getRawText() : self.logsys?.getRawText();
            if (raw && raw.trim().length > 0) {
                self.copyToClipboard(raw);
            }
        });

        // Click-to-copy for network KPI values (IP, MAC)
        document.querySelectorAll('.netwcard .copyable').forEach(el => {
            const handleCopy = () => {
                const val = el.textContent?.trim();
                if (val && val !== '—') {
                    self.copyToClipboard(val);
                }
            };
            el.addEventListener('click', handleCopy);
            el.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCopy();
                }
            });
        });

        // Start visibility-aware dashboard & live telemetry pollers
        this.schedulePoller('dd', this.refreshDashIntl, () => self.getDashData());
        this.schedulePoller('opch', this.refreshtempChartIntl, () => self.opchChartDataReload());

        // Modal confirm buttons
        document.querySelector('#modal-rbt-alert button.submit')?.addEventListener('click', function () {
            self.doReboot('#cntr831', this);
        });
        document.querySelector('#modal-rst-alert button.submit')?.addEventListener('click', function () {
            self.doReset('#cntr833', this);
        });

        // Manual chart reload buttons
        document.getElementById('pwst-chart-reload')?.addEventListener('click', async () => {
            await self.pwstChartDataReload();
            ohSnap(t('js.chartReloaded'), self.info);
        });
        document.getElementById('trecs-chart-reload')?.addEventListener('click', async () => {
            await self.tctChartDataReload();
            ohSnap(t('js.chartReloaded'), self.info);
        });

        Tooltip();
        Dropdown();
        Modal();

        setTimeout(() => {
            document.getElementById('loader')?.classList.add('hidden');
        }, 600);
    },

    _syncCoolingPill: function (isCooling) {
        const pill = document.getElementById('cooling-state-pill');
        if (!pill) return;
        const on = Boolean(isCooling);
        pill.textContent = on ? 'ON' : 'OFF';
        pill.classList.toggle('is-on', on);
    },

    copyToClipboard: async function (text) {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
            }
            ohSnap(t('js.copiedToClipboard'), this.info);
        } catch (e) {
            // Silently ignore clipboard denial
        }
    },

    toggleCooling: async function () {
        try {
            const r = await apiRequest($restURL.toggleCoolingUrl, { method: 'POST' });
            if (r?.isclng === true) {
                this._syncCoolingPill(true);
                ohSnap(t('index.js.coolerIsOn'), this.info);
            } else if (r?.isclng === false) {
                this._syncCoolingPill(false);
                ohSnap(t('index.js.coolerIsOff'), this.info);
            } else {
                ohSnap(t('index.js.failedCoolerOnOff'), this.err);
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    initCharts: function () {
        this.charts['optmp'] = new tempChart('op-chart-tmp');
        this.charts['opram'] = new ramChart('op-chart-ram');
        this.charts['pwrmx'] = new powerStateChart('pwr-chart');
        document.addEventListener('themeChange', e => {
            this.charts['pwrmx'].update(e.detail.theme);
            this.pwstChartRedraw();
        });
        this.charts['trecs'] = new tempTimelineChart('trecs-chart');
        document.getElementById('dc-period')?.addEventListener('change', () => {
            this.tctChartRedraw();
        });
    },

    opchChartDataReload: async function () {
        try {
            const r = await apiRequest($restURL.infoGraphUrl, { method: 'POST' });
            if (isNonEmptyResponse(r)) {
                Object.keys(r).forEach(tsSec => {
                    const tm = parseInt(tsSec, 10) * 1000;
                    const entry = r[tsSec];
                    if (!entry) return;
                    this.charts['optmp'].update({ x: tm, y: entry.st }, { x: tm, y: entry.bt });
                    this.charts['opram'].update({ x: tm, y: entry.r }, { x: tm, y: entry.r3 });
                });
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    pwstChartDataReload: async function () {
        try {
            const r = await apiRequest($restURL.dataChartUrl, { method: 'POST', responseType: 'text' });
            if (r && r.length > 0) {
                this.pwstChartData = r.split('\n');
                this.pwstChartRedraw();
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    pwstChartRedraw: function () {
        if (!Array.isArray(this.pwstChartData) || this.pwstChartData.length === 0) return;

        this.charts['pwrmx'].reset();
        const currentYear = new Date().getFullYear();
        const dataset = [];

        for (let m = 0; m < 12; m++) {
            const month = [];
            const daysTotal = daysInMonth(currentYear, m);
            for (let d = 0; d < daysTotal; d++) {
                const dt = new Date(currentYear, m, d + 1);
                month.push({
                    x: d,
                    y: 0,
                    t: dt.toLocaleString([], { month: 'long', day: 'numeric' }),
                    e: []
                });
            }
            dataset.push(month);
        }

        const addDatasetEvent = (ts, eventData) => {
            if (!ts || ts <= 0) return;
            const dt = new Date(ts);
            // Ignore entries from previous years or unsynced 1970 timestamps (prevents Feb 29 crash)
            if (dt.getFullYear() !== currentYear) return;
            const month = dt.getMonth();
            const day = dt.getDate() - 1;
            if (dataset[month]?.[day]) {
                dataset[month][day].y++;
                dataset[month][day].e.push(eventData);
            }
        };

        let dateStart = 0;
        let prg = [];
        let dayEvent = [];

        for (let i = 0; i < this.pwstChartData.length; i++) {
            const ln = this.pwstChartData[i].trim();
            if (!ln) continue;
            const parts = ln.split(';');
            const ts = parseInt(parts[0], 10) * 1000;
            const evCode = parseInt(parts[1], 10);
            const evType = parseInt(parts[2], 10);
            if (!ts || ts <= 0 || Number.isNaN(evCode) || Number.isNaN(evType)) continue;

            if (evType === 0) {
                if (dateStart !== 0) {
                    prg.push([ts, evCode]);
                }
                if (evCode === 3) {
                    dateStart = ts;
                } else if (evCode === 2 && dateStart !== 0) {
                    dayEvent.push({
                        x: dateStart,
                        d: (ts - dateStart) / 1000,
                        prg: prg
                    });
                    addDatasetEvent(dateStart, dayEvent);
                    dateStart = 0;
                    prg = [];
                    dayEvent = [];
                }
            } else if (evType === 1 && dateStart !== 0) {
                dayEvent.push({
                    x: ts,
                    e: batteryStatusToString(evCode, false)
                });
            }
        }

        this.charts['pwrmx'].dataset(dataset);
    },

    tctChartDataReload: async function () {
        try {
            const r = await apiRequest($restURL.tempChartUrl, { method: 'POST', responseType: 'text' });
            if (r && r.length > 0) {
                this.tctChartData = r.split('\n');
                this.tctChartRedraw();
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    tctChartRedraw: function () {
        if (!Array.isArray(this.tctChartData) || this.tctChartData.length === 0) return;

        this.charts['trecs'].reset();
        const sd = document.getElementById('dc-period')?.value || '0';
        const tsStart = new Date();
        const tsEnd = new Date();
        tsStart.setHours(0, 0, 0, 0);
        tsEnd.setHours(23, 59, 59, 999);

        let ts = 0;
        let te = 0;
        switch (sd) {
            default:
            case '0':
                ts = tsStart.getTime();
                te = tsEnd.getTime();
                break;
            case '1':
                ts = tsStart.getTime() - 86400000;
                te = tsEnd.getTime() - 86400000;
                break;
            case '2':
                ts = tsStart.getTime() - 86400000 * 6;
                te = tsEnd.getTime();
                break;
            case '3':
                ts = tsStart.getTime() - 86400000 * 29;
                te = tsEnd.getTime();
                break;
            case '4':
                ts = 0;
                te = 0;
                break;
        }

        const datasetsSt = [];
        const datasetsBt = [];
        for (let i = 0; i < this.tctChartData.length; i++) {
            const ln = this.tctChartData[i].trim();
            if (!ln) continue;
            const p = ln.split(';');
            const dt = parseInt(p[0], 10) * 1000;
            if (!dt || dt <= 0) continue;
            if ((ts === 0 && te === 0) || (ts <= dt && dt <= te)) {
                datasetsSt.push({ x: dt, y: parseFloat(p[1]) });
                datasetsBt.push({ x: dt, y: parseFloat(p[2]) });
            }
        }
        this.charts['trecs'].dataset(datasetsSt, datasetsBt);
    },

    setRefreshLogs: function (enabled) {
        this._logsAutoRefresh = Boolean(enabled);
        if (this._logsAutoRefresh) {
            this.schedulePoller('logarf', this.refreshLogsIntl, async () => {
                await this.logsys.reload(err => this.handleErrorResponse(err));
                if (this._loadedTabs.logsnmp) {
                    await this.logsnmp.reload(err => this.handleErrorResponse(err));
                }
            });
        } else if (this._pollTimers['logarf']) {
            clearTimeout(this._pollTimers['logarf']);
            this._pollTimers['logarf'] = null;
        }
    },

    setLogVariant: function (variant) {
        window.settings?.set('logVariant', variant);
        this.logsys?.setVariant(variant);
        this.logsnmp?.setVariant(variant);
        document.querySelectorAll('[data-log-variant-btn]').forEach(btn => {
            btn.classList.toggle('is-active', btn.getAttribute('data-log-variant-btn') === variant);
        });
    },

    initSidebar: function () {
        const navLinks = document.querySelectorAll('.sidebar li.item > a');
        navLinks.forEach(link => {
            link.addEventListener('click', event => {
                event.preventDefault();
                let tab = link.getAttribute('href');
                if (tab !== '#home' && tab !== '#conf') tab = '#home';

                document.querySelectorAll('div.pagecontainer').forEach(container => {
                    container.classList.remove('grid');
                    container.classList.add('hidden');
                });
                const activePanel = document.querySelector(tab);
                activePanel?.classList.remove('hidden');
                activePanel?.classList.add('grid');

                navLinks.forEach(a => a.classList.remove('active'));
                link.classList.add('active');
                window.location.hash = tab;
            });

            if (window.location.hash === link.getAttribute('href')) {
                link.classList.add('active');
            }
        });
    },

    doReset: async function (countdownEl, controlEl) {
        if (controlEl) {
            controlEl.setAttribute('disabled', 'disabled');
            controlEl.classList.add('disabled');
        }
        try {
            const r = await apiRequest($restURL.resetUrl, { method: 'POST' });
            if (!isNonEmptyResponse(r) || r.done !== true || r.err !== undefined) {
                ohSnap(
                    t('index.js.errErasingConfigErr') + (r?.err !== undefined ? ` (${r.err})` : ''),
                    this.err
                );
            } else {
                ohSnap(t('index.js.infoErasingConfig'), this.info);
                this.showCountdownAt(countdownEl, this.resetCountdown, () => {
                    window.location.reload();
                });
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    doGenerateSerial: async function () {
        try {
            const r = await apiRequest($restURL.genSerial, { method: 'POST' });
            if (!isNonEmptyResponse(r) || r.serial === undefined || r.err !== undefined) {
                ohSnap(
                    t('index.js.errWhileGenerateSerial') + (r?.err !== undefined ? ` (${r.err})` : ''),
                    this.err
                );
            } else {
                const serialContainer = document.querySelector('div.device-serial > div:first-child');
                if (serialContainer) {
                    serialContainer.textContent = r.serial;
                }
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    parseDashboardData: function () {
        const sc = document.querySelector('.syscard');
        const bt = document.querySelector('.battcard');
        const nw = document.querySelector('.netwcard');
        const d = this.dashboardData;

        const setText = (root, sel, val) => {
            const el = root?.querySelector(sel);
            if (el) el.textContent = String(val ?? '');
        };

        const battstate = batteryStatusToString(d.battst);
        const uptime = secondsToHRts(d.uptm);
        const outputstatus = outputStatusToString(d.outst);
        const battdiast = batteryDiagStatusToString(d.battdiast);
        const battlifetime = secondsToHRts(d.ltime);
        const currentDTime = d.ctime ? new Date(d.ctime * 1000) : null;
        const lchd = d.batchd ? new Date(d.batchd) : null;

        // System card
        setText(sc, '.outload', `${d.outload}%`);
        setText(sc, '.systmp', `${d.systmp}°C`);
        setText(sc, '.ram', `${d.ram} / ${d.ram3}`);
        setText(sc, '.uptm', uptime);
        setText(sc, '.battst', battstate);
        setText(sc, '.outst', outputstatus);

        const outstEl = sc?.querySelector('.outst');
        if (outstEl) {
            const isOnline = d.outst === 2;
            outstEl.classList.add('status-pill');
            outstEl.classList.toggle('is-online', isOnline);
            outstEl.classList.toggle('is-alert', !isOnline);
            outstEl.classList.toggle('animate-pulse', !isOnline);
            outstEl.classList.toggle('animate-delay-700', !isOnline);
        }

        // Battery card
        setText(bt, '.battcap', `${d.battcap}%`);
        setText(bt, '.batchd', lchd && !Number.isNaN(lchd.getTime()) ? lchd.toLocaleDateString() : '—');
        this._syncCoolingPill(d.isclng);
        const fanEl = document.getElementById('fan748');
        if (fanEl) {
            fanEl.setAttribute(
                'class',
                d.isclng ? 'fill-[#EAE1FF] animate-spin animate-duration-2000 mr-2' : 'hidden'
            );
        }
        setText(bt, '.battmp', `${d.battmp}°C`);
        setText(bt, '.involt', `${d.involt}V / ${d.infreq}Hz`);
        setText(bt, '.outvolt', `${d.outvolt}V / ${d.outfreq}Hz`);
        setText(bt, '.battdiast', battdiast);
        setText(bt, '.ltime', battlifetime);

        // Network card
        setText(nw, '.ip', d.ip);
        setText(nw, '.ap', d.ap);
        setText(nw, '.sm', d.sm);
        setText(nw, '.gw', d.gw);
        setText(nw, '.mac', d.mac);
        setText(
            nw,
            '.ctime',
            currentDTime && d.ctime > 0
                ? currentDTime.toLocaleString([], {
                      year: 'numeric',
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                  })
                : '—'
        );
    },

    getDashData: async function () {
        try {
            const r = await apiRequest($restURL.getDashDataUrl, { method: 'POST' });
            if (!isNonEmptyResponse(r) || r.err !== undefined) {
                ohSnap(
                    t('index.js.errNoDataDashbrd') + (r?.err !== undefined ? ` (${r.err})` : ''),
                    this.err
                );
            } else {
                this.dashboardData = r;
                this.parseDashboardData();
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    getCfg: async function () {
        try {
            const r = await apiRequest($restURL.getCfgUrl, { method: 'POST' });
            if (!isNonEmptyResponse(r) || r.err !== undefined) {
                ohSnap(
                    t('index.js.errNoConfigData') + (r?.err !== undefined ? ` (${r.err})` : ''),
                    this.err
                );
                return;
            }

            const setVal = (name, val) => {
                const el = document.querySelector(`[name="${name}"]`);
                if (el) el.value = val ?? '';
            };
            const enableSubmit = name => {
                document.querySelector(`input[name="${name}"]`)?.removeAttribute('disabled');
            };

            setVal('battmplt', r.battmplt);
            setVal('battmput', r.battmput);
            setVal('devtmplt', r.devtmplt);
            setVal('devtmput', r.devtmput);
            setVal('ntpsrv', r.ntpsrv);
            setVal('ntpsrvfb', r.ntpsrvfb);
            setVal('ntpsrvsitl', r.ntpsrvsitl);

            // Timezone selector
            const tzSelect = document.querySelector('select[name="ntptmoff"]');
            if (tzSelect) {
                for (let i = 0; i < tzSelect.options.length; i++) {
                    if (parseInt(tzSelect.options[i].value, 10) === r.ntptmoff) {
                        tzSelect.selectedIndex = i;
                        break;
                    }
                }
            }

            // SSID selector (safe programmatic match instead of attribute selector interpolation)
            const ssidSelect = document.querySelector('select[name="ssid"]');
            if (ssidSelect) {
                ssidSelect.dataset.defaultValue = r.ssid || '';
                const hasExisting = Array.from(ssidSelect.options).some(opt => opt.value === r.ssid);
                if (!hasExisting && r.ssid) {
                    const node = document.createElement('option');
                    node.value = r.ssid;
                    node.textContent = r.ssid;
                    ssidSelect.appendChild(node);
                }
                ssidSelect.value = r.ssid || '';
            }

            const ssidKeyInput = document.querySelector('input[name="ssidkey"]');
            if (ssidKeyInput) {
                ssidKeyInput.value = r.ssidkey || '';
                ssidKeyInput.dataset.defaultValue = r.ssidkey || '';
            }
            setVal('apkey', r.apkey);
            enableSubmit('configsys');

            // SNMP
            setVal('snmpport', r.snmpport);
            setVal('snmptraport', r.snmptraport);
            setVal('snmploctn', r.snmploctn);
            setVal('snmpcontct', r.snmpcontct);
            setVal('snmpbatrpldt', r.snmpbatrpldt);
            enableSubmit('configsnmp');

            const serialContainer = document.querySelector('div.device-serial > div:first-child');
            if (serialContainer) {
                serialContainer.textContent = r.snum !== '' ? r.snum : t('index.js.pressGenSerial');
            }

            // Security
            setVal('authtmout', r.authtmout);
            setVal('snmpgckey', r.snmpgckey);
            setVal('snmpsckey', r.snmpsckey);
            setVal('adlogin', r.adlogin);
            setVal('adpass', r.adpass);
            enableSubmit('configsec');
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    submitConfigForm: async function (formName, url) {
        const form = document.querySelector(`form[name="${formName}"]`);
        if (!form) return;
        try {
            const r = await apiRequest(url, { method: 'POST', body: form });
            if (!isNonEmptyResponse(r) || r.err !== undefined) {
                ohSnap(
                    t('js.errEmptyResponse') + (r?.err !== undefined ? ` (${r.err})` : ''),
                    this.err
                );
            } else {
                ohSnap(t('index.js.doneConfigUpdated'), this.info);
            }
        } catch (err) {
            this.handleErrorResponse(err);
        }
    },

    setSysCfg: function () {
        return this.submitConfigForm('confsys', $restURL.sysSetCfgUrl);
    },

    setSNMPCfg: function () {
        return this.submitConfigForm('confsnmp', $restURL.snmpSetCfgUrl);
    },

    setSecCfg: function () {
        return this.submitConfigForm('confsec', $restURL.secSetCfgUrl);
    },

    sendUpdate: async function (el) {
        if (!el?.files?.[0]) return;
        const loader = document.getElementById('modal-loader');
        loader?.classList.add('show');

        const formData = new FormData();
        formData.append(el.name, el.files[0]);

        try {
            await apiRequest($restURL.updateUrl, {
                method: 'POST',
                body: formData,
                timeout: 120000
            });
            ohSnap(t('js.updateSuccessful'), this.info);
            this.showCountdownAt('#cntr835', this.updateCountdown, () => {
                window.location.reload();
            });
        } catch (_) {
            ohSnap(t('js.errUpdateFailed'), this.warn);
            loader?.classList.remove('show');
        } finally {
            el.value = '';
        }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    tinyUPS.init();
});
