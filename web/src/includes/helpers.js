import { t } from './i18n';

const OUTPUT_STATUS_KEYS = {
    1: 'js.outstUnknown',
    2: 'js.outstOnLine',
    3: 'js.outstOnBattery',
    4: 'js.outstOnSmartBoost',
    5: 'js.outstTimedSleeping',
    6: 'js.outstSoftwareBypass',
    7: 'js.outstOff',
    8: 'js.outstRebooting',
    9: 'js.outstSwitchedBypass',
    10: 'js.outstHardwareFailureBypass',
    11: 'js.outstSleepingUntilPowerReturn',
    12: 'js.outstOnSmartTrim',
    13: 'js.outstEcoMode',
    14: 'js.outstHotStandby',
    15: 'js.outstOnBatteryTest'
};

/**
 * Translate numeric SNMP output status code into localized text
 */
const outputStatusToString = s => t(OUTPUT_STATUS_KEYS[s] || 'js.outstUnknown');
const outputStatusToSting = outputStatusToString;

/**
 * Format duration in seconds into a human-readable localized string
 */
const secondsToHRts = seconds => {
    let rem = Math.max(0, Math.floor(Number(seconds) || 0));
    if (rem === 0) {
        return `0 ${t('js.sec')}`;
    }

    const parts = [];
    const units = [
        [31556952, 'js.year', true],
        [86400, 'js.day', true],
        [3600, 'js.hr', true],
        [60, 'js.min', false]
    ];

    for (let i = 0; i < units.length; i++) {
        const [divisor, key, plural] = units[i];
        if (rem >= divisor) {
            const val = Math.floor(rem / divisor);
            rem %= divisor;
            parts.push(`${val} ${t(key, plural ? { count: val } : undefined)}`);
        }
    }
    if (rem > 0) {
        parts.push(`${rem} ${t('js.sec')}`);
    }
    return parts.join(' ');
};

/**
 * Translate diagnostic battery status code
 */
const batteryDiagStatusToString = s => {
    switch (s) {
        case 4:
            return t('js.battStFault');
        case 7:
            return t('js.battStCapacityLow');
        case 3:
        default:
            return t('js.battStNormal');
    }
};

/**
 * Returns localized battery status name and optionally updates dashboard alert indicator classes
 */
const batteryStatusToString = (code, alterIndicators = true) => {
    const wrapper = alterIndicators ? document.querySelector('.indicators-wrapper') : null;
    const firstNav = alterIndicators ? document.querySelector('.sidebar li:first-child') : null;

    if (wrapper) {
        wrapper.classList.remove('battery-low-alert', 'battery-faulty-alert', 'battery-unknown', 'battery-normal');
    }
    if (firstNav) {
        firstNav.classList.remove('battery-low-nav-alert', 'battery-faulty-nav-alert');
    }

    switch (code) {
        case 2:
            wrapper?.classList.add('battery-normal');
            return t('js.battStNormal');
        case 3:
            wrapper?.classList.add('battery-low-alert');
            firstNav?.classList.add('battery-low-nav-alert');
            return t('js.battStLow');
        case 4:
            wrapper?.classList.add('battery-faulty-alert');
            firstNav?.classList.add('battery-faulty-nav-alert');
            return t('js.battStFaulty');
        case 1:
        default:
            wrapper?.classList.add('battery-unknown');
            return t('js.battStUnknown');
    }
};

/**
 * Get number of days in a month (month range: 0-11)
 */
function daysInMonth(year, month) {
    if (month < 0 || month > 11) return -1;
    return new Date(year, month + 1, 0).getDate();
}

export {
    outputStatusToString,
    outputStatusToSting,
    secondsToHRts,
    batteryDiagStatusToString,
    batteryStatusToString,
    daysInMonth
};
