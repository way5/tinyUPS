import './error.scss';
import { tinyUPS } from './common.js';

Object.assign(tinyUPS, {
    initPage: function () {}
});

document.addEventListener('DOMContentLoaded', () => {
    tinyUPS.init();
});
