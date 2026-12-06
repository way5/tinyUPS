let outsideHandlerBound = false;

/**
 * Zero-dependency Dropdown initializer.
 * Uses pure viewport-clamped fixed/absolute positioning and a single shared
 * document click listener (fixes Popper instance leaks and global mouseup preventDefault bugs).
 *
 * @param {string} [selector='[data-dropdown]']
 */
export default function Dropdown(selector = '[data-dropdown]') {
    const triggers = Array.from(document.querySelectorAll(selector || '[data-dropdown]'));

    triggers.forEach(item => {
        item.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();

            const wasOpen = item.classList.contains('show');
            // Close any other open dropdowns first
            triggers.forEach(other => {
                if (other !== item) other.classList.remove('show');
            });

            if (wasOpen) {
                item.classList.remove('show');
                return;
            }

            item.classList.add('show');

            const rawOffset = item.dataset.dropdownOffset ? item.dataset.dropdownOffset.split(',') : ['0', '8'];
            const offsetX = parseInt(rawOffset[0], 10) || 0;
            const offsetY = parseInt(rawOffset[1], 10) || 8;
            const parent = item.parentElement;
            if (!parent) return;

            const menus = parent.querySelectorAll(':scope > .dropdown-menu');
            const tr = item.getBoundingClientRect();

            menus.forEach(menu => {
                menu.style.position = 'fixed';
                menu.style.top = `${Math.round(tr.bottom + offsetY)}px`;
                // Align right edge cleanly within viewport
                const menuRect = menu.getBoundingClientRect();
                let left = tr.left + (tr.width - menuRect.width) / 2 + offsetX;
                left = Math.max(8, Math.min(left, window.innerWidth - menuRect.width - 8));
                menu.style.left = `${Math.round(left)}px`;
            });
        });
    });

    if (!outsideHandlerBound) {
        outsideHandlerBound = true;
        document.addEventListener('click', e => {
            const target = e.target;
            if (!(target instanceof Element)) return;
            if (target.closest('[data-dropdown]') || target.closest('.clickable')) return;
            document.querySelectorAll('[data-dropdown].show').forEach(el => el.classList.remove('show'));
        });
    }
}
