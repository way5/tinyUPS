/**
 * Vanilla modal controller supporting [data-modal-toggle], .modal-close,
 * backdrop clicks, and Escape key dismissal.
 *
 * @param {string} [selector='[data-modal-toggle]']
 */
export default function Modal(selector = '[data-modal-toggle]') {
    const triggers = document.querySelectorAll(selector || '[data-modal-toggle]');
    const allModals = () => document.querySelectorAll('.modal');

    triggers.forEach(item => {
        const key = item.dataset.modalToggle;
        const dialog = document.getElementById(key) || (key ? document.querySelector(key) : null);
        if (!dialog) {
            console.warn('(!) no such modal with selector: ' + key);
            return;
        }

        item.addEventListener('click', () => {
            allModals().forEach(m => {
                if (m !== dialog) m.classList.remove('show');
            });
            dialog.classList.add('show');
        });

        dialog.querySelectorAll('.modal-close, .modal-backdrop-overlay').forEach(closer => {
            closer.addEventListener('click', e => {
                e.preventDefault();
                dialog.classList.remove('show');
            });
        });
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            allModals().forEach(m => m.classList.remove('show'));
        }
    });
}
