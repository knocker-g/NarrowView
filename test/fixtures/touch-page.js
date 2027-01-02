// A watch page under a finger: the fullscreen page with the player as a phone shows it, on
// the normal page and in fullscreen. It reacts to the marks as src/touch-controls.css and
// src/control-places.css do, and to the mark of src/seek-across.css.
const { createFullscreenPage } = require('./fullscreen-page.js');
const { FakeElement, allowWrites } = require('./fake-browser.js');

const UPRIGHT = Object.freeze({ view: [411.4, 740], player: [0, 56, 411.4, 231.4], video: [0, 56, 411.4, 231.4], chat: [12, 560, 387, 400] });
const TURNED = Object.freeze({ view: [923.4, 411.4], player: [0, 56, 640, 360], video: [0, 56, 640, 360], chat: [652, 56, 260, 360] });
const FOLDED = 'ytp-xsmall-width-mode';
const PAGE_STATES = Object.freeze(['fullscreen', 'squeezeback', 'panel-expanded']); // of the watch page, beside a panel
const BESIDE = 'ytp-delhi-horizontal-volume-controls'; // the volume has its slider beside it then
const SMALL = 528; // the page folds some buttons away in a player that is less wide

// Above the lower edge of the bar: the row of the time and of fullscreen, and the seek bar.
const HEIGHTS = Object.freeze({ page: { row: 97, seek: 17 }, low: { row: 97, seek: 17 }, fullscreen: { row: 158, seek: 77 } });

// Puts the controls where the style sheet does. The player and the bar stay as they are.
function addPlaces(page, input) {
    const { player, buttons, chat } = page;
    const kind = () => (input.isFinger && input.isEffective && input.arePlacesEffective && player.getAttribute('data-ynv-touch-controls') !== null ? player.getAttribute('data-ynv-control-places') : null);
    const isActive = () => kind() !== null && (page.isFullscreen() ? ['fullscreen', 'low'] : ['page']).includes(kind());
    const isPanel = (name) => isActive() && (player.getAttribute('data-ynv-panel-buttons') ?? '').split(' ').includes(name);
    const px = (name) => Number.parseFloat(player.style.getPropertyValue(name));
    const room = () => {
        const [top, left, width, height] = player.rect;
        return { left: left + 12, width: px('--ynv-places-width'), top: top + height - px('--ynv-places-height'), bottom: top + height };
    };
    const move = (element, getBox) => {
        const { get, value } = Object.getOwnPropertyDescriptor(element, 'rect');
        Object.defineProperty(element, 'rect', { get: () => (get ? get() : value) && (isActive() ? getBox(room(), get ? get() : value) : get ? get() : value) });
    };
    const find = (name) => player.querySelector(`.ytp-${name}`);
    const inMiddle = (offset, size) => ({ left, width, top, bottom }) => [Math.max((top + bottom) / 2 - size / 2, top) - 20, left + width / 2 + offset - size / 2, size, size];
    const atTop = (slot) => ({ left, width, top }) => [top + 8 + (input.shift ?? 0), left + width - slot * 48, 48, 48];
    const inRow = (getLeft, size) => (current) => [current.bottom - HEIGHTS[kind()].row, getLeft(current), size, 48];
    // In a low player it begins 101 above the lower edge.
    move(find('play-button'), (current) => { const [top, ...others] = inMiddle(0, 60)(current); return [Math.min(top, current.bottom - 161), ...others]; });
    move(find('prev-button'), inMiddle(-80, 48));
    move(find('next-button'), inMiddle(80, 48));
    ['settings-button', 'subtitles-button', 'mute-button'].forEach((name, index) => move(find(name), atTop(index + 1)));
    // The volume with its slider beside it stays in the row, and the time comes after both.
    const isBeside = () => player.classes.includes(BESIDE);
    const mute = Object.getOwnPropertyDescriptor(find('mute-button'), 'rect').get;
    Object.defineProperty(find('mute-button'), 'rect', { get: () => (isActive() && isBeside() ? inRow(({ left }) => left, 48)(room()) : mute()) });
    move(find('time-wrapper'), inRow(({ left }) => left + (isBeside() ? 119 : 0), 121));
    move(find('fullscreen-button'), inRow(({ left, width }) => left + width - 48, 48));
    move(find('right-controls'), inRow(({ left, width }) => left + width - 48, 48));
    // From one end of the screen to the other, below all of them: the panel ends above it.
    const { root } = page;
    const isAcross = () => input.isAcrossEffective && kind() === 'fullscreen' && isActive() && ['data-ynv-seek-across', ...PAGE_STATES].every((name) => root.getAttribute(name) !== null) &&
        page.browser.document.clientWidth > page.browser.document.clientHeight;
    move(buttons.seekBar, (current, box) => [current.bottom - (isAcross() ? 26 : HEIGHTS[kind()].seek), box[1], box[2], 5]);
    const shorten = (element) => {
        const { get, value } = Object.getOwnPropertyDescriptor(element, 'rect');
        const own = () => (get ? get() : value);
        Object.defineProperty(element, 'rect', { configurable: true, get: () => { const box = own(); return box && isAcross() ? [box[0], box[1], box[2], box[3] - 40] : box; } });
    };
    [chat, page.chatPanel].filter(Boolean).forEach(shorten);
    const { elementsFromPoint } = page.browser.document;
    page.browser.document.elementsFromPoint = (x, y) => {
        const [top, left, width] = buttons.seekBar.rect ?? [0, 0, 0];
        // A message over the page, there or not wherever the bar is.
        if (input.cover && y >= page.browser.document.clientHeight - 40) return [input.cover];
        return isAcross() && y >= top - 24 && x >= left && x <= left + width ? [input.isBarCovered ? chat : buttons.seekBar] : elementsFromPoint(x, y);
    };

    // What the page shows for the video in fullscreen. The last one stays pressed while the chat is open.
    const quick = player.append(new FakeElement('div', { classes: ['ytp-fullscreen-quick-actions'] }));
    const list = quick.append(new FakeElement('yt-player-quick-action-buttons'));
    const state = { toggles: 2, pressed: null };
    const toggles = () => {
        list.children = [];
        for (let index = 0; index < state.toggles; index += 1) {
            const button = new FakeElement('button', { rect: page.isFullscreen() ? [300, 200 + 48 * index, 48, 48] : null });
            const isLast = index === state.toggles - 1;
            Object.defineProperty(button, 'attributes', { get: () => ({ 'aria-pressed': isLast ? state.pressed ?? String(chat.rect !== null && chat.rect[1] < page.browser.document.clientWidth) : 'false' }) });
            list.append(new FakeElement('toggle-button-view-model', { children: [button] }));
        }
    };
    toggles();
    const listButton = new FakeElement('button', { classes: ['ytp-playlist-menu-button'] });
    const own = { place: [20, 700], isEffective: true, step: 1 };
    Object.defineProperty(listButton, 'rect', {
        get: () => {
            if (!page.isFullscreen()) return null;
            const isMoved = own.isEffective && isPanel('playlist');
            return [own.place[0] + (isMoved ? px('--ynv-playlist-y') * own.step : 0), own.place[1] + (isMoved ? px('--ynv-playlist-x') * own.step : 0), 48, 48];
        }
    });
    return {
        quick: list, listButton, ownList: own, quickState: state,
        setToggles(count, pressed = null) { Object.assign(state, { toggles: count, pressed }); toggles(); },
        setPlaylist(isThere) {
            if (isThere === (listButton.parentNode !== null)) return;
            if (isThere) player.append(listButton); else listButton.detach();
            page.browser.mutate(player, isThere ? { added: [listButton] } : { removed: [listButton] });
        },
        room
    };
}

const PICTURES = Object.freeze({
    quality: 'M9 3C8.11 2.99 7.25 3.29 6.54 3.83', speed: 'M12 1c1.44 0 2.87.28 4.21.83a11', subtitles: 'M21.20 3.01L21 3H3L2.79 3.01C2.30',
    sleep: 'M12.33 1.00C12.22 1.00 12.11', boost: 'M11.48 2.14 3.91 6.68A6 6', cinematic: 'M12 .5C11.73 .5 11.48 .60', annotations: 'M9.65 6.00L9.5 6H2.5'
});
const CLASSES = Object.freeze({ audio: 'ytp-audio-menu-item', volume: 'ytp-drc-menu-item' });
const ITEMS = Object.freeze(['volume', 'boost', 'cinematic', 'annotations', 'audio', 'subtitles', 'sleep', 'speed', 'quality']); // in the page's order
const LEFT = ['quality', 'speed', 'subtitles', 'audio', 'sleep'];

// The settings menu: its items, where the style sheet puts them, and how the page opens it.
function addMenu(page, input) {
    const { player } = page;
    const button = player.querySelector('.ytp-settings-button');
    const state = { isOpen: false, cut: null, lost: null, names: ITEMS, isEffective: true };
    const mark = (name) => (input.isFinger && state.isEffective ? player.getAttribute(`data-ynv-menu-${name}`) : null);
    const px = (name) => Number.parseFloat(player.style.getPropertyValue(name));
    const popup = player.append(new FakeElement('div', { classes: ['ytp-settings-menu'], rect: null }));
    const panel = popup.append(new FakeElement('div', { classes: ['ytp-panel'] }));
    const list = panel.append(new FakeElement('div', { classes: ['ytp-panel-menu'] }));
    const isKeyboard = () => player.classes.includes('ytp-probably-keyboard-focus');
    const isTwo = () => mark('columns') !== null && !isKeyboard() && state.names.includes('quality');
    const getBox = () => {
        const [top, left, width, height] = player.rect;
        if (mark('sheet') === 'page') return [top + height - px('--ynv-menu-sheet-height'), left, width, px('--ynv-menu-sheet-height')];
        if (mark('sheet') === 'fullscreen') return [top + 28 + (height - px('--ynv-menu-sheet-height')) / 2, left + 8, width - 16, px('--ynv-menu-sheet-height')];
        const size = isTwo() ? [560, Math.min(256, px('--ynv-menu-columns-height'))] : [340, Math.min(state.names.length * 48 + 16, (height - 72) * 0.82)];
        if (mark('centre') !== null && !state.isOff) {
            const start = Math.max(px('--ynv-menu-centre-start'), Math.min(px('--ynv-menu-centre-x') - size[0] / 2, px('--ynv-menu-centre-end') - size[0]));
            return [top + px('--ynv-menu-centre-y') - size[1] / 2, left + start, ...size];
        }
        const end = Math.min(left + width, state.isWide ? Infinity : page.browser.document.clientWidth);
        return [top + height - 78 - size[1], end - 12 - size[0], ...size];
    };
    const place = (name) => {
        const [top, left, width] = getBox();
        if (name === state.lost) return [top, left, 0, 0];
        if (isTwo()) {
            const column = state.names.filter((other) => LEFT.includes(other) === LEFT.includes(name));
            const index = LEFT.includes(name) ? LEFT.filter((other) => column.includes(other)).indexOf(name) : column.indexOf(name);
            return [top + 8 + 48 * index, left + 8 + (LEFT.includes(name) ? 0 : 272), 264, 48];
        }
        const order = mark('order');
        const names = order === null || isKeyboard() ? state.names : order === 'reverse' ? [...state.names].reverse()
            : [...LEFT, 'volume', 'boost', 'cinematic', 'annotations'].filter((other) => state.names.includes(other));
        const index = names.indexOf(name) < 0 ? names.length : names.indexOf(name);
        return [top + 8 + 48 * index, left + 8, width - 16, 48];
    };
    Object.defineProperty(popup, 'rect', { get: () => (state.isOpen ? getBox() : null) });
    const createItem = (name) => {
        const label = new FakeElement('div', { classes: ['ytp-menuitem-label'] });
        Object.defineProperty(label, 'scrollWidth', { get: () => (name === state.cut ? 140 : 100) });
        const picture = PICTURES[name.split('#')[0]] ?? 'M1 1h22v22H1z';
        const icon = new FakeElement('div', { classes: ['ytp-menuitem-icon'], children: [new FakeElement('path', { attributes: { d: picture } })] });
        const item = new FakeElement('div', { classes: ['ytp-menuitem', ...(CLASSES[name] ? [CLASSES[name]] : [])], children: [icon, label] });
        Object.defineProperty(item, 'rect', { get: () => (state.isOpen ? place(name) : null) });
        return item;
    };
    const fill = (names = ITEMS) => { state.names = names; list.children = []; names.forEach((name) => list.append(createItem(name))); };
    fill();
    // The button is above the page's other parts, unless something lies on it.
    const { elementsFromPoint } = page.browser.document;
    page.browser.document.elementsFromPoint = (x, y) => {
        const [top, left, width, height] = button.rect ?? [0, 0, 0, 0];
        return state.isOpen && !state.isCovered && x >= left && x <= left + width && y >= top && y <= top + height ? [button] : elementsFromPoint(x, y);
    };
    const tell = (isOpen) => { state.isOpen = isOpen; return page.browser.changeAttribute(button, 'aria-expanded', String(isOpen)); };
    return {
        menu: Object.assign(state, {
            popup, panel, list, fill, ITEMS,
            open: () => tell(true),
            close: () => tell(false),
            // Another level, which has a header.
            goBelow() { panel.append(new FakeElement('div', { classes: ['ytp-panel-header'] })); },
            goBack() { panel.children = panel.children.filter((child) => child === list); }
        })
    };
}

// input.isFinger can be changed. isEffective: whether the style sheet has an effect.
function createTouchPage({ controls = {}, ...options } = {}) {
    const input = { isFinger: true, isEffective: true, arePlacesEffective: true, isAcrossEffective: true, isBarCovered: false, shift: 0 };
    const page = createFullscreenPage({ connect: false, panel: {}, controls: { left: ['previous', 'play', 'next', 'mute', 'time'], ...controls }, ...options });
    const { player, window, document } = page;
    allowWrites(player);
    allowWrites(document); // the root of the page has a mark too, for what is outside of the player
    const media = { '(pointer: coarse)': () => input.isFinger, '(orientation: landscape)': () => document.clientWidth > document.clientHeight };
    window.matchMedia = (query) => ({ matches: media[query]?.() ?? false });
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
    page.isFullscreen = () => document.fullscreenElement === document;
    // In fullscreen the page goes by the size of the screen, whatever is open beside the player.
    const fold = () => setClass(FOLDED, (page.isFullscreen() ? document.clientWidth : player.rect[2]) < SMALL);
    const panels = addPlaces(page, input);
    const menu = addMenu(page, input);
    return Object.assign(page, panels, menu, {
        input, setClass,
        arrange(overrides) {
            arrange(overrides);
            fold();
        },
        enter(overrides) {
            PAGE_STATES.forEach((name) => { page.root.attributes[name] = ''; });
            enter(overrides);
            fold();
        },
        // Back on the page. Without a place: as a phone that is held upright.
        leave(overrides = UPRIGHT) {
            page.arrange(overrides);
            PAGE_STATES.forEach((name) => { delete page.root.attributes[name]; });
            page.browser.setFullscreen(null);
        },
        marks: () => Object.keys(player.attributes).filter((name) => name.startsWith('data-ynv-')).map((name) => name.slice(9)),
        value: (name) => player.style.getPropertyValue(name)
    });
}

module.exports = { UPRIGHT, TURNED, FOLDED, createTouchPage };
