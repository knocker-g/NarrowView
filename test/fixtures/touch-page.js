// A watch page under a finger: the fullscreen page with the player as a phone shows it, on
// the normal page and in fullscreen. It reacts to the marks as src/touch-controls.css and
// src/control-places.css do.
const { createFullscreenPage } = require('./fullscreen-page.js');
const { FakeElement, allowWrites } = require('./fake-browser.js');

const UPRIGHT = Object.freeze({ view: [411.4, 740], player: [0, 56, 411.4, 231.4], video: [0, 56, 411.4, 231.4], chat: [12, 560, 387, 400] });
const TURNED = Object.freeze({ view: [923.4, 411.4], player: [0, 56, 640, 360], video: [0, 56, 640, 360], chat: [652, 56, 260, 360] });
const FOLDED = 'ytp-xsmall-width-mode';
const SMALL = 528; // the page folds some buttons away in a player that is less wide

// Above the lower edge of the bar: the row of the time and of fullscreen, and the seek bar.
const HEIGHTS = Object.freeze({ page: { row: 97, seek: 17 }, fullscreen: { row: 158, seek: 77 } });

// Puts the controls where the style sheet does. The player and the bar stay as they are.
function addPlaces(page, input) {
    const { player, buttons, chat } = page;
    const kind = () => (input.isFinger && input.isEffective && input.arePlacesEffective && player.getAttribute('data-ynv-touch-controls') !== null ? player.getAttribute('data-ynv-control-places') : null);
    const isActive = () => kind() !== null && kind() === (page.isFullscreen() ? 'fullscreen' : 'page');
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
    move(find('play-button'), inMiddle(0, 60));
    move(find('prev-button'), inMiddle(-80, 48));
    move(find('next-button'), inMiddle(80, 48));
    ['settings-button', 'subtitles-button', 'mute-button'].forEach((name, index) => move(find(name), atTop(index + 1)));
    move(find('time-wrapper'), inRow(({ left }) => left, 121));
    move(find('fullscreen-button'), inRow(({ left, width }) => left + width - 48, 48));
    move(find('right-controls'), inRow(({ left, width }) => left + width - 48, 48));
    move(buttons.seekBar, (current, box) => [current.bottom - HEIGHTS[kind()].seek, box[1], box[2], 5]);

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

// input.isFinger can be changed. isEffective: whether the style sheet has an effect.
function createTouchPage({ controls = {}, ...options } = {}) {
    const input = { isFinger: true, isEffective: true, arePlacesEffective: true, shift: 0 };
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
    page.isFullscreen = () => document.fullscreenElement === document;
    const panels = addPlaces(page, input);
    return Object.assign(page, panels, {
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
        value: (name) => player.style.getPropertyValue(name)
    });
}

module.exports = { UPRIGHT, TURNED, FOLDED, createTouchPage };
