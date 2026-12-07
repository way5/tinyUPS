/**
 * Zero-dependency toast notifications matching the existing .ohsnap-wrapper / .ohsnap-container styles.
 * Replaces ohsnap-tailwind + jQuery fadeIn/fadeOut and uses textContent to prevent XSS.
 */

export const DEFAULT_MAX_TOASTS = 10;
let maxToasts = DEFAULT_MAX_TOASTS;

/**
 * Set the maximum number of simultaneous active toasts (minimum 1).
 *
 * @param {number} limit
 * @returns {number} active max toast limit
 */
export function setOhSnapMaxToasts(limit) {
    const parsed = parseInt(limit, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
        maxToasts = parsed;
    }
    return maxToasts;
}

function getActiveToasts(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(':scope > .ohsnap-wrapper:not([data-ohsnap-dismissing])'));
}

function layoutToasts(container, fallbackTop = 36, fallbackRight = 36) {
    const active = getActiveToasts(container);
    if (active.length === 0) return;
    const baseTop = Number.isFinite(active[0]._baseTop) ? active[0]._baseTop : fallbackTop;
    const baseRight = Number.isFinite(active[0]._baseRight) ? active[0]._baseRight : fallbackRight;
    active.forEach((node, idx) => {
        node.style.top = `${baseTop + idx * 4}px`;
        node.style.right = `${Math.max(0, baseRight + idx * 4)}px`;
        node.style.zIndex = String(100 + idx);
    });
}

// Pause older toast timers while newer toasts are visible so the top toast always closes first (LIFO)
function armTopToastTimer(container) {
    const active = getActiveToasts(container);
    if (active.length === 0) return;

    for (let i = 0; i < active.length - 1; i++) {
        if (active[i]._dismissTimer) {
            clearTimeout(active[i]._dismissTimer);
            active[i]._dismissTimer = null;
        }
    }

    const top = active[active.length - 1];
    if (top._duration > 0 && !top._dismissTimer) {
        top._dismissTimer = setTimeout(() => ohSnapX(top), top._duration);
    }
}

export function ohSnapX(element) {
    const targets = element ? [element] : Array.from(document.querySelectorAll('.ohsnap-wrapper'));
    const containers = new Set();

    targets.forEach(el => {
        if (!el || !el.parentNode) return;
        if (el._dismissTimer) {
            clearTimeout(el._dismissTimer);
            el._dismissTimer = null;
        }
        if (el.dataset.ohsnapDismissing === '1') return;
        el.dataset.ohsnapDismissing = '1';
        el.style.opacity = '0';
        containers.add(el._container || el.parentNode);
        setTimeout(() => {
            el.remove();
        }, 300);
    });

    containers.forEach(container => {
        layoutToasts(container);
        armTopToastTimer(container);
    });
}

export function ohSnap(text, options = {}) {
    const opts = {
        title: undefined,
        styles: undefined,
        duration: 7000,
        container: 'body',
        top: 36,
        right: 36,
        ...options
    };

    const rawLimit = opts.maxToasts !== undefined ? parseInt(opts.maxToasts, 10) : maxToasts;
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? rawLimit : maxToasts;

    const container = document.querySelector(opts.container) || document.body;
    const active = getActiveToasts(container);
    // Evict oldest toast(s) when stack reaches configured limit
    while (active.length >= limit) {
        const oldest = active.shift();
        if (oldest) {
            ohSnapX(oldest);
        }
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'ohsnap-wrapper transition-all duration-300';
    wrapper.style.opacity = '0';
    wrapper._duration = opts.duration;
    wrapper._container = container;
    wrapper._baseTop = opts.top;
    wrapper._baseRight = opts.right;

    const card = document.createElement('div');
    const bgClass = opts.styles?.bg || 'ohsnap-base';
    const borderClass = opts.styles?.border ? ` border ${opts.styles.border}` : '';
    card.className = `ohsnap-container shadow-lg cursor-pointer ${bgClass}${borderClass}`;

    const content = document.createElement('div');
    content.className = 'content';

    if (opts.title) {
        const titleEl = document.createElement('div');
        titleEl.className = 'title';
        titleEl.textContent = String(opts.title);
        content.appendChild(titleEl);
    }

    const msgEl = document.createElement('p');
    msgEl.textContent = String(text ?? '');
    content.appendChild(msgEl);
    card.appendChild(content);

    if (opts.styles?.icon) {
        const iconEl = document.createElement('div');
        iconEl.className = `icon-wrapper shrink-0 ${opts.styles.icon}`;
        card.appendChild(iconEl);
    }

    wrapper.appendChild(card);
    container.appendChild(wrapper);
    layoutToasts(container, opts.top, opts.right);

    requestAnimationFrame(() => {
        wrapper.style.opacity = '1';
    });

    wrapper.addEventListener('click', () => ohSnapX(wrapper));
    armTopToastTimer(container);
}
