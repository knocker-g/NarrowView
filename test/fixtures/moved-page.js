// A watch page that is moved down as a whole, as the page's own drag of the player leaves it, or
// anything else would. Boxes marked "device" were measured with the first candidate of 1.1.0 on
// an Android phone, as [left, top, width, height]. They were handed on as text.
const { loadProduct } = require('./product-page.js');
const { allowWrites } = require('./fake-browser.js');
const { createTouchPage } = require('./touch-page.js');

const DEVICE = Object.freeze({
    page: { view: [411.4, 709], player: [0, 56, 411.4, 240], video: [0, 60.4, 411.4, 231.2], chat: [12, 560, 387, 400] }, // the player: device
    fullscreen: { view: [923.4, 411.4], player: [0, 0, 600.4, 411.4], video: [96, 0, 732, 412], chat: [600.4, 0, 323, 411.4] }, // device
    fitted: [0, 36.9, 600.4, 337.7], // device: the picture as it is corrected
    shifts: [61, 38], // device: after the first and after the second swipe
    movedPlayer: [117, 94], // device: its upper edge on the page after each of the two
    movedFullscreen: { player: [0, 61, 600.4, 411.4], video: [96, 61, 732, 412], chat: [600.4, 61, 323, 371.4] } // device
});

function openMoved({ edit, missing, withObserver = true } = {}) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    const { root, window, browser } = page;
    [root, ...root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    const state = { shift: 0, isEffective: true, animations: [], observers: 0 };
    const isDragged = () => root.classes.includes('gesture-dragging');
    // As drag-rest.css has it.
    const isHeld = () => page.input.isFinger && state.isEffective && isDragged() && root.getAttribute('data-ynv-drag-rest') !== null;
    const shiftNow = () => (isHeld() ? 0 : state.shift);
    for (const element of [root, ...root.querySelectorAll('*')]) {
        const read = element.getBoundingClientRect;
        element.getBoundingClientRect = () => { const box = read.call(element); return element.getClientRects().length ? { ...box, top: box.top + shiftNow() } : box; };
    }
    Object.defineProperty(root, 'computed', { get: () => ({ transform: shiftNow() ? `matrix(1, 0, 0, 1, 0, ${shiftNow()})` : 'none' }) });
    root.getAnimations = () => state.animations;
    const watching = new Set();
    if (withObserver) {
        window.IntersectionObserver = class {
            constructor(callback, options) { Object.assign(this, { callback, options }); state.observers += 1; }
            observe(target) { this.target = target; watching.add(this); }
            disconnect() { watching.delete(this); }
        };
    }
    page.arrange(DEVICE.page);
    const told = loadProduct(window, { edit, missing });
    page.wait();
    // Tells what a browser would when the player has come into view, or left it.
    const see = () => {
        const { top, height } = page.player.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(top + height, page.document.clientHeight) - Math.max(top, 0)) / height;
        [...watching].forEach((observer) => observer.callback([{ intersectionRatio: ratio }]));
        const asked = browser.frames.size;
        page.wait();
        return asked;
    };
    const again = () => { window.emit('resize'); page.wait(); };
    return Object.assign(page, {
        told, state, watching, see, again, shiftNow,
        top: () => Math.round(page.player.getBoundingClientRect().top * 10) / 10,
        isMarked: () => root.getAttribute('data-ynv-drag-rest') !== null,
        isFitted: () => page.video.getAttribute('data-ynv-fullscreen-fit') === 'active',
        blockOf: (name) => window.YouTubeNarrowViewRuntime.getCurrent().eligibility[name].reason,
        // The page moves with the finger, and is left there when the browser takes it over.
        drag(shift, { isEnded = false } = {}) {
            if (!isDragged()) root.classes.push('gesture-dragging');
            state.shift = shift;
            if (isEnded) { root.classes = root.classes.filter((name) => name !== 'gesture-dragging'); state.shift = 0; }
        },
        lift(type = 'touchend') { browser.emitDocument(type, page.video, { touches: [] }); page.wait(); },
        goFullscreen() { page.enter(DEVICE.fullscreen); page.wait(); again(); },
        goPage() { page.leave(); page.arrange(DEVICE.page); again(); }
    });
}

module.exports = { DEVICE, openMoved };
