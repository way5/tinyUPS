import { t } from './i18n';

const PLACEMENT_CLASSES = {
    top: "[&[data-tooltip-placement^='top']]:after:top-full [&[data-tooltip-placement^='top']]:after:left-1/2 [&[data-tooltip-placement^='top']]:after:-translate-x-1/2 [&[data-tooltip-placement^='top']]:after:border-t-gray-800 [&[data-tooltip-placement^='top']]:after:border-t-6 [&[data-tooltip-placement^='top']]:after:border-r-6 [&[data-tooltip-placement^='top']]:after:border-b-0 [&[data-tooltip-placement^='top']]:after:border-l-6",
    right: "[&[data-tooltip-placement^='right']]:after:right-full [&[data-tooltip-placement^='right']]:after:top-1/2 [&[data-tooltip-placement^='right']]:after:-translate-y-1/2 [&[data-tooltip-placement^='right']]:after:border-r-gray-800 [&[data-tooltip-placement^='right']]:after:border-t-6 [&[data-tooltip-placement^='right']]:after:border-r-6 [&[data-tooltip-placement^='right']]:after:border-b-6 [&[data-tooltip-placement^='right']]:after:border-l-0",
    bottom: "[&[data-tooltip-placement^='bottom']]:after:bottom-full [&[data-tooltip-placement^='bottom']]:after:left-1/2 [&[data-tooltip-placement^='bottom']]:after:-translate-x-1/2 [&[data-tooltip-placement^='bottom']]:after:border-b-gray-800 [&[data-tooltip-placement^='bottom']]:after:border-t-0 [&[data-tooltip-placement^='bottom']]:after:border-r-6 [&[data-tooltip-placement^='bottom']]:after:border-b-6 [&[data-tooltip-placement^='bottom']]:after:border-l-6",
    left: "[&[data-tooltip-placement^='left']]:after:left-full [&[data-tooltip-placement^='left']]:after:top-1/2 [&[data-tooltip-placement^='left']]:after:-translate-y-1/2 [&[data-tooltip-placement^='left']]:after:border-l-gray-800 [&[data-tooltip-placement^='left']]:after:border-t-6 [&[data-tooltip-placement^='left']]:after:border-r-0 [&[data-tooltip-placement^='left']]:after:border-b-6 [&[data-tooltip-placement^='left']]:after:border-l-6"
};

let activeTooltip = null;

function clearActiveTooltip() {
    if (activeTooltip) {
        activeTooltip.remove();
        activeTooltip = null;
    }
}

function positionTooltip(trigger, tooltip, preferredPlacement, gap) {
    const tr = trigger.getBoundingClientRect();
    const tt = tooltip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let placement = preferredPlacement;
    // Flip horizontally/vertically if clipped by viewport
    if (placement === 'right' && tr.right + gap + tt.width > vw) placement = 'left';
    else if (placement === 'left' && tr.left - gap - tt.width < 0) placement = 'right';
    else if (placement === 'top' && tr.top - gap - tt.height < 0) placement = 'bottom';
    else if (placement === 'bottom' && tr.bottom + gap + tt.height > vh) placement = 'top';

    let top = 0;
    let left = 0;
    if (placement === 'right') {
        top = tr.top + (tr.height - tt.height) / 2;
        left = tr.right + gap;
    } else if (placement === 'left') {
        top = tr.top + (tr.height - tt.height) / 2;
        left = tr.left - tt.width - gap;
    } else if (placement === 'bottom') {
        top = tr.bottom + gap;
        left = tr.left + (tr.width - tt.width) / 2;
    } else {
        top = tr.top - tt.height - gap;
        left = tr.left + (tr.width - tt.width) / 2;
    }

    // Clamp inside viewport
    left = Math.max(8, Math.min(left, vw - tt.width - 8));
    top = Math.max(8, Math.min(top, vh - tt.height - 8));

    tooltip.setAttribute('data-tooltip-placement', placement);
    tooltip.style.position = 'fixed';
    tooltip.style.top = `${Math.round(top)}px`;
    tooltip.style.left = `${Math.round(left)}px`;
}

/**
 * Zero-dependency Tooltip initializer (replaces @popperjs/core without listener leaks)
 *
 * @param {string} [selector='[data-tooltip]']
 */
export default function Tooltip(selector = '[data-tooltip]') {
    const items = document.querySelectorAll(selector || '[data-tooltip]');
    items.forEach(item => {
        const key = item.dataset.tooltip;
        if (!key) return;

        const show = () => {
            clearActiveTooltip();
            const text = t(key);
            if (!text) return;

            const placement = item.dataset.tooltipPlacement || 'right';
            const rawOffset = item.dataset.offset ? item.dataset.offset.split(',') : [];
            const gap = rawOffset.length >= 2 ? parseInt(rawOffset[1], 10) || 10 : 10;

            const tooltip = document.createElement('div');
            tooltip.className = `tooltip ${PLACEMENT_CLASSES[placement] || PLACEMENT_CLASSES.top}`;
            tooltip.setAttribute('role', 'tooltip');
            tooltip.textContent = text;
            document.body.appendChild(tooltip);
            activeTooltip = tooltip;

            positionTooltip(item, tooltip, placement, gap);
        };

        item.addEventListener('mouseenter', show);
        item.addEventListener('mouseleave', clearActiveTooltip);
        item.addEventListener('blur', clearActiveTooltip);
    });

    window.addEventListener('scroll', clearActiveTooltip, { passive: true });
}
