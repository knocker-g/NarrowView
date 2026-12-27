// A watch page under a finger: the fullscreen page with the player as a phone shows it, on
// the normal page and in fullscreen. It reacts to the marks as src/touch-controls.css does.
const { createFullscreenPage } = require('./fullscreen-page.js');
const { allowWrites } = require('./fake-browser.js');

const UPRIGHT = Object.freeze({ view: [411.4, 740], player: [0, 56, 411.4, 231.4], video: [0, 56, 411.4, 231.4], chat: [12, 560, 387, 400] });
const TURNED = Object.freeze({ view: [923.4, 411.4], player: [0, 56, 640, 360], video: [0, 56, 640, 360], chat: [652, 56, 260, 360] });
const FOLDED = 'ytp-xsmall-width-mode';
const SMALL = 528; // the page folds some buttons away in a player that is less wide

// input.isFinger can be changed. isEffective: whether the style sheet has an effect.
function createTouchPage({ controls = {}, ...options } = {}) {
    const input = { isFinger: true, isEffective: true };
    const page = createFullscreenPage({ connect: false, panel: {}, controls: { left: ['previous', 'play', 'next', 'mute', 'time'], ...controls }, ...options });
    const { player, window, document } = page;
    allowWrites(player);
    window.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' && input.isFinger });
    const find = (name) => player.querySelector(`.ytp-${name}-button`);
    const isMarked = (name) => input.isFinger && input.isEffective && player.getAttribute(`data-ynv-${name}`) !== null;
    const isFolded = () => player.classes.includes(FOLDED);
    // 32 in a small player, and the one for fullscreen is folded away.
    const play = find('play');
    const { get } = Object.getOwnPropertyDescriptor(play, 'rect');
    Object.defineProperty(play, 'rect', {
        get: () => { const box = get(); return isFolded() && !isMarked('touch-controls') ? [box[0], box[1], 32, 32] : box; }
    });
    const exit = find('fullscreen');
    const exitBox = Object.getOwnPropertyDescriptor(exit, 'rect').get;
    Object.defineProperty(exit, 'rect', { get: () => (isFolded() && !isMarked('open-controls') ? null : exitBox()) });
    player.classes.push('ytp-delhi-modern');
    const { arrange, enter } = page;
    const setClass = (name, isOn) => {
        player.classes = [...player.classes.filter((other) => other !== name), ...(isOn ? [name] : [])];
    };
    return Object.assign(page, {
        input, setClass,
        arrange(overrides) {
            arrange(overrides);
            setClass(FOLDED, player.rect[2] < SMALL);
        },
        enter(overrides) {
            enter(overrides);
            setClass(FOLDED, player.rect[2] < SMALL);
        },
        // Back on the page. Without a place: as a phone that is held upright.
        leave(overrides = UPRIGHT) {
            page.arrange(overrides);
            page.browser.setFullscreen(null);
        },
        marks: () => Object.keys(player.attributes).filter((name) => name.startsWith('data-ynv-')).map((name) => name.slice(9)),
        value: (name) => player.style.getPropertyValue(name),
        isFullscreen: () => document.fullscreenElement === document
    });
}

module.exports = { UPRIGHT, TURNED, FOLDED, createTouchPage };
