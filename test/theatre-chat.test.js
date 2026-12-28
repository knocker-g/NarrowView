// Theatre mode with an open chat, held upright, with the places that were measured on a
// real device: the page itself keeps 402 px beside the player for the chat, whatever the
// width of the screen is, so 9 px are left for the video. First the correction, on a page
// that arranges itself as the style sheet and the page's own script do (tried in Chrome).
// Then the same page under a mouse, where nothing touches it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadProduct } = require('./fixtures/product-page.js');
const { FakeElement, watchRoot, createBrowser, allowWrites } = require('./fixtures/fake-browser.js');
const { POLICIES, MIN_PLAYER_PX, MAX_WIDTH_PX, isInEffect } = require('../src/theatre-chat-policy.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replaceAll('\r\n', '\n');
const { js } = JSON.parse(read('trial/manifest.json')).content_scripts[1];

const MARK = 'data-ynv-theatre-chat';
const FIT = 'data-ynv-theatre-fit';
const PANEL = 402;
const urlOf = (letter) => `https://www.youtube.com/watch?v=${letter.repeat(11)}`;

// Lays itself out from its own state, the mark and the media conditions of the style sheet.
// measure() is what the page does when it sizes its picture; it is not told of a style.
function createPhone({ view = [411.4, 757.3], theatre = true, isOpen = true, isFinger = true, panel = `${PANEL}px`, isEffective = true, load = {} } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    const [player, video, chat, iframe] = ['#movie_player', 'video', 'ytd-live-chat-frame', 'iframe'].map((selector) => root.querySelector(selector));
    const browser = createBrowser({ href: urlOf('A'), root, width: view[0], height: view[1] });
    const { window, document } = browser;
    const page = { theatre, isOpen, isEffective, isFinger, keyboard: 0 };
    [root, ...root.querySelectorAll('*')].forEach(allowWrites);
    const has = (name) => root.attributes[name] !== undefined;
    const isWide = () => page.isEffective && page.isFinger && window.innerWidth <= 721.98 && !document.fullscreenElement &&
        (window.innerWidth < window.innerHeight || window.screen.width <= window.screen.height) &&
        [MARK, 'theater', 'fixed-panels', 'is-single-column'].every(has);
    const isFixed = () => has('fixed-panels') && !isWide();
    const playerWidth = () => window.innerWidth - (isFixed() ? PANEL : 0);
    const boxes = new Map([
        [player, () => [56, 0, playerWidth(), 240]],
        [chat, () => (isFixed() ? [56, window.innerWidth - PANEL, PANEL, window.innerHeight - 56]
            : [has('fixed-panels') ? 296 : 344, 8, window.innerWidth - 16, page.isOpen ? 400 : 0])],
        [video, () => {
            if (video.attributes[FIT] !== undefined) {
                const px = (name) => Number.parseFloat(video.style.getPropertyValue(`--ynv-theatre-${name}`));
                return [56 + px('top'), px('left'), px('width'), px('height')];
            }
            return [56 + page.written.top, page.written.left, page.written.width, page.written.height];
        }]
    ]);
    boxes.set(iframe, boxes.get(chat));
    for (const [element, get] of boxes) {
        Object.defineProperty(element, 'rect', { get, set() {} });
        for (const [name, index] of [['clientWidth', 2], ['clientHeight', 3]]) Object.defineProperty(element, name, { get: () => get()[index], set() {} });
    }
    Object.assign(video, { videoWidth: 854, videoHeight: 480 });
    Object.defineProperty(video, 'computed', { get: () => {
        const [top, left] = video.rect;
        return { position: 'absolute', left: `${left}px`, top: `${top - 56}px` };
    } });
    Object.defineProperty(chat, 'computed', { get: () => ({ position: isFixed() ? 'fixed' : 'relative' }) });
    root.computed = { getPropertyValue: (name) => (name === '--ytd-watch-flexy-sidebar-width' ? panel : '') };
    Object.defineProperty(document, 'scrollWidth', { get: () => window.innerWidth, set() {} });
    window.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' && page.isFinger });
    const measure = () => {
        const width = Math.min(playerWidth(), 240 / 480 * 854);
        const height = width * 480 / 854;
        page.written = { left: (playerWidth() - width) / 2, top: (240 - height) / 2, width, height };
        video.style.setProperty('width', `${width}px`);
        video.style.setProperty('height', `${height}px`);
    };
    // What the page does when one of its modes changes: the attributes, then its own size.
    const arrange = ({ isSilent = false } = {}) => {
        const isFull = Boolean(document.fullscreenElement);
        const set = { theater: page.theatre, 'fixed-panels': page.theatre && page.isOpen && !isFull, 'is-single-column': true, 'live-chat-present-and-expanded': page.isOpen };
        for (const [name, on] of Object.entries(set)) {
            if (on === has(name)) continue;
            if (on) root.attributes[name] = ''; else delete root.attributes[name];
        }
        if (page.isOpen) delete chat.attributes.collapsed; else chat.attributes.collapsed = '';
        if (!isSilent) measure();
    };
    const wait = (rounds = 6) => {
        for (let round = 0; round < rounds; round += 1) {
            browser.runFrame();
            browser.runTimers();
        }
    };
    const told = [];
    page.start = () => { told.push(...loadProduct(window, load)); wait(); return page; };
    arrange();
    return Object.assign(page, {
        browser, window, document, root, player, video, chat, told, wait, measure, arrange,
        has, widths: () => [player, video].map(({ rect }) => Math.round(rect[2])),
        marks: () => [root, ...root.querySelectorAll('*')].flatMap(({ attributes }) => Object.keys(attributes).filter((name) => name.startsWith('data-ynv-'))),
        status: (name = 'theatreChat') => window.YouTubeNarrowViewRuntime.getStatus().features[name],
        reasonOf: (name) => window.YouTubeNarrowViewRuntime.getCurrent().eligibility[name].reason,
        change(state = {}, options) {
            Object.assign(page, state);
            arrange(options);
            window.emit('resize');
            wait();
        },
        turn([width, height]) {
            Object.assign(window, { innerWidth: width, innerHeight: height });
            Object.assign(window.screen, { width, height });
            Object.assign(document, { clientWidth: width, clientHeight: height });
            Object.assign(window.visualViewport, { width, height });
            page.change();
        },
        visit(letter) {
            browser.navigate(urlOf(letter));
            root.attributes['video-id'] = letter.repeat(11);
            page.change();
        }
    });
}

test('the player gets the whole width and the page its own picture, at every change of the mode', () => {
    const page = createPhone();
    assert.deepEqual(page.widths(), [9, 9], 'as it was measured on the device');
    page.start();
    assert.deepEqual([page.has(MARK), page.player.rect[2], page.chat.rect[0]], [true, 411.4, 296]);
    page.change();
    assert.deepEqual([page.widths(), page.video.attributes[FIT]], [[411, 411], undefined], 'measured by the page itself');
    for (const state of [{ isOpen: false }, { isOpen: true }, { theatre: false }, { theatre: true }]) {
        Object.assign(page, state);
        page.arrange(); // before anything of ours has run
        assert.deepEqual(page.widths(), [411, 411], JSON.stringify(state));
        page.change();
        assert.deepEqual([page.widths(), page.has(MARK), page.video.attributes[FIT]], [[411, 411], true, undefined]);
    }
    assert.deepEqual(page.told, []);
});

test('the mark is there with the first measurement, before anything has settled', () => {
    const page = createPhone();
    const { window, browser } = page;
    loadProduct(window);
    browser.runFrame();
    assert.equal(page.has(MARK), true);
    // In a page that is as high as a keyboard leaves it, the screen tells how it is held.
    page.wait();
    Object.assign(window, { innerHeight: 300 });
    Object.assign(page.document, { clientHeight: 300 });
    page.change({}, { isSilent: true });
    assert.equal(page.video.attributes[FIT], 'active');
});

test('the mark stays through the next videos, turns and fullscreen, and is written once', () => {
    const page = createPhone().start();
    const { setAttribute, removeAttribute } = page.root;
    let writes = 0;
    page.root.setAttribute = (name, value) => { writes += name === MARK ? 1 : 0; setAttribute(name, value); };
    page.root.removeAttribute = (name) => { writes += name === MARK ? 1 : 0; removeAttribute(name); };
    for (const letter of 'BCDEF') {
        page.browser.navigate(urlOf(letter));
        assert.equal(page.has(MARK), true, 'also between two videos');
        page.window.emit('resize');
        page.wait();
        assert.equal(page.has(MARK), true, 'and when it is measured with the name of the video before');
        page.root.attributes['video-id'] = letter.repeat(11);
        page.arrange();
        assert.deepEqual(page.widths(), [411, 411], letter);
        page.change();
    }
    page.turn([757.3, 411.4]);
    assert.deepEqual([page.has(MARK), page.widths()[0]], [true, 355], 'on its side as the page has it');
    page.turn([411.4, 757.3]);
    assert.deepEqual(page.widths(), [411, 411]);
    page.document.fullscreenElement = page.document;
    page.arrange();
    page.browser.emitDocument('fullscreenchange');
    page.wait();
    assert.equal(page.has(MARK), true);
    page.document.fullscreenElement = null;
    page.arrange();
    assert.deepEqual(page.widths(), [411, 411], 'at once');
    page.browser.emitDocument('fullscreenchange');
    page.wait();
    assert.deepEqual([writes, page.status().failedVideos, page.status().state], [0, 0, 'CONNECTED']);
    assert.equal(page.browser.timers.size + page.browser.frames.size, 0, 'and nothing goes on');
});

test('another page, another node or the end take it back; nothing of it stays', () => {
    const page = createPhone().start();
    page.visit('B');
    page.browser.navigate('https://www.youtube.com/');
    assert.deepEqual([page.marks(), /--ynv/.test(JSON.stringify(page.video.attributes))], [[], false]);
    page.visit('C');
    assert.equal(page.has(MARK), true);
    page.window.YouTubeNarrowViewRuntime.destroy();
    assert.deepEqual(page.marks(), []);
});

test('a picture from before, and a page that is silent: it is fitted, and given back when the page measures', () => {
    const page = createPhone().start();
    assert.equal(page.video.attributes[FIT], 'active');
    const [top, left, width, height] = page.video.rect;
    assert.ok(Math.abs(width - 411.4) < 0.1 && Math.abs(height - 411.4 * 480 / 854) < 0.1, `${width} x ${height}`);
    assert.ok(Math.abs(left) < 0.1 && Math.abs(top - 60.4) < 0.1, `${left} ${top}`);
    page.video.attributes.style = `max-width: 900px; ${page.video.attributes.style}`; // not the width
    for (let round = 0; round < 4; round += 1) {
        page.change({}, { isSilent: true });
        assert.equal(page.video.attributes[FIT], 'active', 'that it works is no reason to end it');
    }
    page.change();
    assert.deepEqual([page.video.attributes[FIT], page.widths()], [undefined, [411, 411]]);
    assert.doesNotMatch(page.video.attributes.style, /--ynv/);
});

test('a mouse, a tablet, a wide window and a width that is not told are left as they are', () => {
    const cases = [
        [{ isFinger: false }, 'no-touch-input'], [{ view: [800, 1280] }, 'room-beside-chat'], [{ view: [722, 1100] }, 'room-beside-chat'],
        [{ panel: '' }, 'panel-width-unknown'], [{ panel: 'auto' }, 'panel-width-unknown']
    ];
    for (const [options, reason] of cases) {
        const page = createPhone(options);
        page.start();
        page.change();
        assert.deepEqual([page.marks().filter((name) => /theatre-(chat|fit)/.test(name)), page.reasonOf('theatreChat')], [[], reason], JSON.stringify(options));
        assert.equal(page.window.YouTubeNarrowViewRuntime.getCurrent().snapshot.theatre.isMarked, false);
    }
    for (const view of [[360, 640], [721, 1100]]) assert.equal(createPhone({ view }).start().has(MARK), true, String(view));
});

test('where it has no effect it is taken back, and not tried again on every measurement', () => {
    const page = createPhone({ isEffective: false }).start();
    let writes = 0;
    const { setAttribute } = page.root;
    page.root.setAttribute = (name, value) => { writes += name === MARK ? 1 : 0; setAttribute(name, value); };
    for (let round = 0; round < 5; round += 1) page.change();
    assert.deepEqual([page.has(MARK), writes], [false, 0]);
    // On its own: the others are not held up by it.
    assert.equal(page.status('chatFit').state, 'CONNECTED');
});

test('without its file only it is missing, and the chat stays where the page has put it', () => {
    const page = createPhone({ load: { missing: ['src/theatre-chat-policy.js'] } }).start();
    page.change();
    assert.deepEqual([page.status().state, page.status('theatreVideo').state, page.status('watchColumn').state], ['NOT_CONNECTED', 'NOT_CONNECTED', 'CONNECTED']);
    assert.deepEqual(page.widths(), [9, 9]);
});

test('a rule of it that throws takes back only it, and after three videos it is not tried again', () => {
    const load = { edit: { 'src/theatre-chat-policy.js': (code) => code.replace('function findChatBlock({ clientViewport: view, theatre }) {', "$& if (window.isBroken) throw new Error('injected');").replaceAll("typeof window !== 'undefined' ? window : globalThis", 'window') } };
    const page = createPhone({ load }).start();
    assert.equal(page.has(MARK), true);
    page.window.isBroken = true;
    for (const letter of 'BCDE') {
        page.visit(letter);
        assert.deepEqual([page.has(MARK), page.widths()[0], page.status('chatFit').state, page.status('watchColumn').state], [false, 9, 'CONNECTED', 'CONNECTED'], letter);
    }
    assert.notEqual(page.status().state, 'CONNECTED');
    page.window.isBroken = false;
    page.visit('F');
    assert.equal(page.has(MARK), false);
});

test('rules: when they match, and what tells a failure', () => {
    const box = (left, top, width, height) => ({ rect: { left, top, width, height }, visible: true });
    const snapshotOf = ({ view = [411, 757], theatre = {}, fullscreen = 'NONE', player = box(0, 56, 411, 240), written = { width: 9.4, height: 5.3 } } = {}) => ({
        identity: { rootKey: 1 }, clientViewport: { width: view[0], height: view[1] }, fullscreen: { state: fullscreen }, scroll: { x: 0 },
        elements: { player, video: box(0, 60, 9, 5) },
        stage: { video: { status: 'MEASURED', written, clientWidth: 9, clientHeight: 5, position: 'absolute', left: 0, top: 4, intrinsicWidth: 854, intrinsicHeight: 480, objectFit: 'contain', objectPosition: '50% 50%' } },
        theatre: { status: 'MEASURED', isTouch: true, isTheatre: true, isFixed: true, isSingle: true, isMarked: true, isScreenPortrait: true, panelWidth: 402, ...theatre }
    });
    assert.equal(isInEffect(snapshotOf()), true);
    assert.equal(isInEffect(snapshotOf({ view: [411, 300] })), true, 'a keyboard');
    for (const [name, change] of Object.entries({
        mouse: { theatre: { isTouch: false } }, off: { theatre: { isTheatre: false } }, closed: { theatre: { isFixed: false } },
        two: { theatre: { isSingle: false } }, full: { fullscreen: 'DOCUMENT' }, wide: { view: [722, 900] }, side: { view: [700, 411], theatre: { isScreenPortrait: false } }
    })) assert.equal(isInEffect(snapshotOf(change)), false, name);
    const [chat, video] = POLICIES;
    assert.deepEqual([MIN_PLAYER_PX, MAX_WIDTH_PX, chat.isStanding, Boolean(video.isStanding)], [320, 721.98, true, false]);
    assert.equal(chat.findBlock(snapshotOf({ view: [757, 411] })), null, 'before it is turned');
    const failureOf = (chatBox, change = {}) => {
        const snapshot = snapshotOf(change);
        snapshot.elements.nativeChat = { ...box(...chatBox), status: 'MEASURED' };
        Object.assign(snapshot.stage, { chatIframe: { ...box(...chatBox), status: 'MEASURED' }, chatVisible: { value: true } });
        return chat.findFailure(snapshot);
    };
    assert.equal(failureOf([8, 296, 395, 400]), null);
    assert.equal(failureOf([8, 296, 395, 400], { player: box(0, 56, 9, 240) }), 'player-not-widened');
    assert.equal(failureOf([8, 56, 395, 400]), 'chat-not-below-player');
    assert.equal(failureOf([8, 296, 420, 400]), 'chat-outside-page');
    assert.equal(failureOf([-20, 296, 395, 400]), 'chat-outside-page');
    assert.equal(failureOf([8, 56, 395, 400], { theatre: { isTheatre: false } }), null, 'nothing is claimed of another mode');
    assert.equal(video.findBlock(snapshotOf()), null);
    assert.equal(video.findBlock(snapshotOf({ theatre: { isTheatre: false } })), 'no-chat-of-theatre-mode');
    assert.equal(video.findBlock(snapshotOf({ theatre: { isMarked: false } })), 'player-not-widened');
    const values = video.plan(snapshotOf());
    assert.deepEqual(values, { left: 0, top: 4.5, width: 411, height: 231.01 });
    // The place of the containing block, and what is written only once.
    const moved = snapshotOf();
    moved.elements.player = box(10, 56, 411, 240);
    moved.elements.video = box(30, 60, 9, 5);
    moved.stage.video.left = 20;
    assert.equal(video.plan(moved).left, 0);
    assert.deepEqual(video.plan(snapshotOf({ player: box(0.3, 56, 411, 240) }), values), values);
    assert.equal(video.findFailure(snapshotOf()), 'not-effective');
    for (const [picture, expected] of [[[0, 60.5, 411, 231], null], [[0, 60.5, 380, 231], 'not-effective'], [[0, 60.5, 411, 200], 'not-effective']]) {
        const fitted = snapshotOf();
        fitted.elements.video = box(...picture);
        assert.equal(video.findFailure(fitted), expected);
    }
    assert.notEqual(video.describeSituation(snapshotOf()), video.describeSituation(snapshotOf({ written: { width: 9.4, height: 231 } })));
    assert.equal(video.findBlock(snapshotOf({ written: { width: 411, height: 100 } })), 'picture-of-the-page', 'a very wide video');
    assert.equal(video.findBlock(snapshotOf({ player: box(0, 56, 9, 240) })), 'player-not-widened');
    assert.equal(video.findBlock(snapshotOf({ written: { width: 411, height: 231 } })), 'picture-of-the-page');
    assert.equal(video.findBlock(snapshotOf({ written: { width: 135, height: 240 } })), 'picture-of-the-page', 'a video held upright');
    assert.equal(video.findBlock(snapshotOf({ written: { width: Number.NaN, height: Number.NaN } })), 'picture-of-the-page');
});

test('the style sheet: the conditions of the policy in every rule, and none of the mark alone', () => {
    const css = read('src/theatre-chat.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(css.match(/@media/g).length, 1);
    const [, media] = /@media ([^{]+)\{/.exec(css);
    for (const query of media.split(',')) assert.match(query, /\(pointer: coarse\) and \(max-width: 721\.98px\)/);
    const rules = [...css.slice(css.indexOf('{') + 1).matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    assert.ok(rules.length >= 10);
    for (const [, selector, body] of rules) {
        assert.ok(selector.trim().startsWith(':root:not(:fullscreen) ytd-watch-flexy[data-ynv-theatre-chat="active"][theater][fixed-panels][is-single-column]'), selector);
        assert.doesNotMatch(body, /display:\s*none|visibility|overflow|zoom|scale|pointer-events/, selector);
        assert.doesNotMatch(selector, /ytp-|liveflow/i, selector);
    }
});

// --- under a mouse ---

function createTheatrePage({ hasPlaylist }) {
    const root = watchRoot('AAAAAAAAAAA');
    Object.assign(root.attributes, { theater: '', 'fixed-panels': '', 'is-single-column': '', squeezeback: '' });
    const [player, video, chat, iframe] = ['#movie_player', 'video', 'ytd-live-chat-frame', 'iframe'].map((selector) => root.querySelector(selector));
    player.place([56, 0, 9, 240]);
    video.place([173, 0, 9, 5]);
    chat.place([56, 9, 402, 398]);
    iframe.place([56, 9, 402, 398]);
    chat.computed = { position: 'fixed' };
    if (hasPlaylist) root.append(new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist', rect: [320, 5, 0, 70] }));
    const hrefOf = (letter) => `https://www.youtube.com/watch?v=${letter.repeat(11)}${hasPlaylist ? '&list=PLsecret' : ''}`;
    const browser = createBrowser({ href: hrefOf('A'), root, width: 411, height: 454 });
    const { window } = browser;
    Object.assign(browser.document.documentElement, { scrollWidth: 411 });
    let clock = 0;
    let controls = null;
    window.performance = { now: () => (clock += 1) };
    window.YouTubeNarrowViewDiagnosticPanel = { connect(_, given) { controls = given; }, setBoot() {}, refresh() {} };
    const context = vm.createContext({ window, URL, structuredClone });
    js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    const settle = () => {
        for (let round = 0; round < 4; round += 1) {
            browser.runFrame();
            browser.runTimers();
        }
    };
    settle();
    return {
        root, settle, status: () => window.YouTubeNarrowViewRuntime.getStatus(),
        go(letter) {
            browser.navigate(hrefOf(letter));
            root.attributes['video-id'] = letter.repeat(11);
            settle();
        },
        copy() {
            controls.readBeforePanel();
            return JSON.parse(controls.exportEvidence({ build: 'P6-7D-0123456789' }, ['layout']));
        }
    };
}

test('without a finger no correction touches a chat that theatre mode has placed beside the player, with or without a playlist', () => {
    for (const hasPlaylist of [true, false]) {
        const page = createTheatrePage({ hasPlaylist });
        for (const letter of ['B', 'C', 'D', 'E', 'F']) page.go(letter);
        const { features } = page.status();
        for (const name of ['fullscreenVideo', 'theatreChat', 'theatreVideo', 'watchColumn', 'chatFit']) {
            assert.deepEqual([name, features[name].state, features[name].failedVideos], [name, 'CONNECTED', 0]);
        }
        const [{ problems, corrections, flags, state }] = page.copy().layout.readings;
        assert.deepEqual(problems, ['PLAYER_NARROW', 'CHAT_BESIDE_PLAYER', 'CHAT_FIXED']);
        assert.match(flags, /^theater .*fixed-panels/);
        assert.ok(state.includes(hasPlaylist ? 'LIST_SHOWN' : 'LIST_NONE'), state);
        assert.match(corrections.chatFit, /^BLOCKED:chat-not-below-player/);
        assert.match(corrections.watchColumn, /^BLOCKED:/);
        const marked = [page.root, ...page.root.querySelectorAll('*')].flatMap((one) => Object.keys(one.attributes));
        assert.deepEqual(marked.filter((name) => /ynv-(column|chat-fit|chat-lift|fullscreen|theatre)/.test(name)), []);
    }
});
