/**
 * Zero-dependency toast notifications matching the existing .ohsnap-wrapper / .ohsnap-container styles.
 * Replaces ohsnap-tailwind + jQuery fadeIn/fadeOut and uses textContent to prevent XSS.
 */

export function ohSnapX(element) {
    const targets = element ? [element] : Array.from(document.querySelectorAll('.ohsnap-wrapper'));
    targets.forEach(el => {
        if (!el || !el.parentNode) return;
        if (el._dismissTimer) {
            clearTimeout(el._dismissTimer);
            el._dismissTimer = null;
        }
        el.style.opacity = '0';
        setTimeout(() => {
            el.remove();
        }, 300);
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

    const container = document.querySelector(opts.container) || document.body;
    const wrapper = document.createElement('div');
    wrapper.className = 'ohsnap-wrapper transition-opacity duration-300';
    wrapper.style.opacity = '0';

    // Stack vertically below any active toasts
    const existing = container.querySelectorAll(':scope > .ohsnap-wrapper');
    let topOffset = opts.top;
    existing.forEach(node => {
        topOffset += node.offsetHeight + 10;
    });
    wrapper.style.top = `${topOffset}px`;
    wrapper.style.right = `${opts.right}px`;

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

    requestAnimationFrame(() => {
        wrapper.style.opacity = '1';
    });

    wrapper.addEventListener('click', () => ohSnapX(wrapper));

    if (opts.duration > 0) {
        wrapper._dismissTimer = setTimeout(() => ohSnapX(wrapper), opts.duration);
    }
}
