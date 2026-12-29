// One fault at a time in the product as it is loaded: what fails is left out as a whole,
// and the others go on. That is judged by what they do to the page, on three pages: the
// width of the column, the frame of the chat, and the picture in fullscreen with the row
// of buttons and the one between them. A fourth one is under a finger.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FILES, loadProduct, insertAfter } = require('./fixtures/product-page.js');
const { FakeElement, allowWrites } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');
const { createChatPage } = require('./fixtures/chat-page.js');
const { createFullscreenPage, DEVICE } = require('./fixtures/fullscreen-page.js');
const { createOrderPage } = require('./fixtures/order-page.js');
const { createTouchPage, UPRIGHT, TURNED } = require('./fixtures/touch-page.js');

const DETAILS = ['titleText', 'channelRow', 'detailsCard', 'descriptionToggle', 'chatCard', 'chatToggle'];
const TOUCH = ['touchControls', 'openControls', 'buttonHints', 'theatreButton', 'expandButton'];
const THEATRE = ['theatreChat', 'theatreVideo'];
const PLACES = ['controlPlaces', 'panelButtons'];
const MENU = ['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider'];
// What cannot work without another one: it is taken back with it.
const BUILDS_ON = { controlPlaces: ['touchControls'], panelButtons: ['touchControls', 'controlPlaces'], seekAcross: ['touchControls', 'controlPlaces'], menuCentre: ['touchControls', 'controlPlaces'] };
const isLostWith = (kind, broken) => broken === kind || Boolean(BUILDS_ON[kind]?.includes(broken));
const FEATURES = ['panelBelow', 'dragRest', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', ...TOUCH, ...PLACES, 'seekAcross', 'liveBar', ...MENU, 'fullscreenControls', 'fullscreenGrid', ...THEATRE, 'pageOrder', 'watchColumn', 'chatFit', ...DETAILS, 'landscapeCards', 'entryWait', 'swipeExit'];
const IN_FULLSCREEN = ['dragRest', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'panelButtons', 'seekAcross', 'liveBar', 'menuColumns', 'menuCentre', 'fullscreenControls', 'fullscreenGrid'];
const HOME = 'https://www.youtube.com/';
const urlOf = (id) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;

const createFullscreen = () => createFullscreenPage({ connect: false, panel: {}, controls: { left: ['previous', 'play', 'next', 'mute', 'time'] } });
const createWithPlaylist = () => createFullscreenPage({ connect: false, panel: { playlist: true }, controls: { left: ['previous', 'play', 'next', 'mute', 'time'] } });
const createWithInfo = () => createFullscreenPage({ connect: false, panel: { info: true }, controls: { left: ['previous', 'play', 'next', 'mute', 'time'] } });
// A live stream that cannot be moved, as the page tells it. The style sheet hides its bar.
const showLive = ({ root, buttons: { seekBar, timeDisplay } }) => {
    timeDisplay.classes.push('ytp-live');
    seekBar.attributes['aria-disabled'] = 'true';
    Object.defineProperty(seekBar, 'computed', { configurable: true, get: () => ({ visibility: root.getAttribute('data-ynv-live-bar') === null ? 'visible' : 'hidden' }) });
};
const hasNothing = (element) => Object.keys(element.attributes).length === 0;
const PAGES = {
    watchColumn: {
        create: () => createColumnPage({ connect: false, readsColumn: false }),
        isCorrected: (page) => page.isApplied() && page.excess() === 0,
        isUntouched: (page) => Object.keys(page.primary.attributes).length === 0,
        wait: (page) => page.wait(10, 14) // one timer for each correction outside of fullscreen
    },
    chatFit: {
        create: () => createChatPage({ connect: false }),
        isCorrected: (page) => page.isApplied() && page.view().below >= 0 && page.view().below < 20,
        isUntouched: (page) => !page.isApplied() && !/ynv/.test(JSON.stringify(page.chat.attributes)),
        wait: (page) => page.wait()
    },
    fullscreenVideo: {
        create: createFullscreen,
        prepare: (page) => page.enter(),
        isCorrected: (page) => {
            const [box, { left, top, width, height }] = [page.box(), page.player.getBoundingClientRect()];
            const share = DEVICE.intrinsic[1] / DEVICE.intrinsic[0];
            return page.isApplied() && [left, top + (height - width * share) / 2, width, width * share].every((value, index) => Math.abs(value - box[index]) < 1);
        },
        isUntouched: (page) => Object.keys(page.video.attributes).length === 0,
        wait: (page) => page.wait()
    },
    fullscreenChat: {
        create: createFullscreen,
        prepare: (page) => page.enter(),
        isCorrected: ({ chat, player }) => Math.abs(chat.rect[2] - 323.2) < 0.1 && chat.rect[0] === player.rect[0] && chat.rect[3] === player.rect[3],
        isUntouched: ({ chatPanel }) => hasNothing(chatPanel),
        wait: (page) => page.wait()
    },
    fullscreenPlaylist: {
        create: createWithPlaylist,
        prepare: (page) => { page.enter(); page.showPlaylist(); },
        isCorrected: ({ playlist, player }) => Math.abs(playlist.rect[2] - 323.2) < 0.1 && playlist.rect[0] === player.rect[0] && playlist.rect[3] === player.rect[3],
        isUntouched: ({ chatPanel }) => hasNothing(chatPanel),
        wait: (page) => page.wait()
    },
    fullscreenPanel: {
        create: createWithInfo,
        prepare: (page) => { page.enter(); page.showInfo(); },
        isCorrected: ({ chatPanel, player }) => Math.abs(chatPanel.rect[2] - 323.2) < 0.1 && chatPanel.rect[0] === player.rect[0] && chatPanel.rect[3] === player.rect[3],
        isUntouched: ({ chatPanel }) => hasNothing(chatPanel),
        wait: (page) => page.wait()
    },
    dragRest: {
        create: createTouchPage,
        prepare: (page) => page.enter({ player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4], chat: [923.4, 0, 402, 411.4] }),
        isCorrected: ({ root }) => root.getAttribute('data-ynv-drag-rest') === 'active',
        isUntouched: ({ root }) => root.getAttribute('data-ynv-drag-rest') === null,
        wait: (page) => { page.window.emit('resize'); page.wait(); }
    },
    panelBelow: {
        create: createTouchPage,
        prepare: (page) => page.arrange(UPRIGHT),
        isCorrected: ({ root }) => root.getAttribute('data-ynv-panel-below') === 'active',
        isUntouched: ({ root }) => root.getAttribute('data-ynv-panel-below') === null,
        wait: (page) => { page.window.emit('resize'); page.wait(); }
    },
    pageOrder: {
        create: createOrderPage,
        isCorrected: (page) => page.isOrdered(),
        isUntouched: (page) => !page.isOrdered(),
        wait: (page) => page.wait()
    },
    fullscreenControls: {
        create: createFullscreen,
        prepare: (page) => page.enter(),
        isCorrected: ({ buttons }) => ['subtitles', 'settings', 'exit'].every(buttons.isReachable) && buttons.isRowInPlayer(),
        isUntouched: ({ controlRow }) => hasNothing(controlRow),
        wait: (page) => page.wait()
    },
    fullscreenGrid: {
        create: createFullscreen,
        prepare: (page) => page.enter(),
        isCorrected: ({ buttons }) => !buttons.hasOverlap(),
        isUntouched: ({ gridButtons }) => hasNothing(gridButtons),
        wait: (page) => page.wait()
    },
    ...Object.fromEntries([...TOUCH, ...PLACES, 'seekAcross', 'liveBar', ...MENU].map((name) => {
        const mark = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        const isMarked = (page) => (['seekAcross', 'liveBar'].includes(name) ? page.root.getAttribute(`data-ynv-${mark}`) !== null : page.marks().includes(mark));
        return [name, {
            create: createTouchPage,
            prepare: (page) => {
                if (name === 'menuOutside') return page.arrange(TURNED); // not on a page held upright
                if (name === 'liveBar') showLive(page);
                if (!['panelButtons', 'seekAcross', 'liveBar', 'menuColumns', 'menuCentre'].includes(name)) return page.arrange(UPRIGHT);
                if (['menuColumns', 'menuCentre'].includes(name)) return page.enter({ player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4], chat: [923.4, 0, 402, 411.4] });
                page.player.append(page.listButton);
                return page.enter({ player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] });
            },
            isCorrected: isMarked,
            isUntouched: (page) => !isMarked(page),
            wait: (page) => {
                // The seek bar goes there once its buttons have been found in their places.
                for (let round = name === 'seekAcross' ? 2 : 1; round > 0; round -= 1) {
                    page.window.emit('resize');
                    page.wait();
                }
            }
        }];
    }))
};

// faults(place, feature): whether that place throws now. edit: of single files.
function open(kind, { missing, edit = {}, faults = () => false, before = null } = {}) {
    const { create, prepare, isCorrected, isUntouched, wait } = PAGES[kind];
    const page = create();
    page.lifecycle.destroy(); // of the fixture
    const listeners = page.browser.listenerCount();
    page.window.faults = faults;
    // The fixtures let only one correction write; here all of them can.
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    const fault = (place) => `if (window.faults('${place}', feature)) throw new Error('injected');`;
    before?.(page);
    const told = loadProduct(page.window, {
        missing,
        edit: {
            'src/settled-correction.js': (code) => [
                ['function onResult({ snapshot, featureApplicability, eligibility }) {', 'result'],
                ['const live = adapter.readIdentity();', 'timer'],
                ['release(detail) {', 'release'],
                ['const reason = findOutOfScope(status);', 'context']
            ].reduce((text, [place, name]) => insertAfter(place, fault(name))(text), code),
            ...edit
        }
    });
    const runtime = page.window.YouTubeNarrowViewRuntime;
    prepare?.(page);
    if (runtime) wait(page);
    return {
        page, told, runtime, listeners,
        wait: () => wait(page),
        states: () => Object.fromEntries(Object.entries(runtime.getStatus().features).map(([name, { state }]) => [name, state])),
        failedVideos: (name) => runtime.getStatus().features[name].failedVideos,
        isCorrected: () => isCorrected(page),
        isUntouched: () => isUntouched(page),
        // As the page goes on to another video, or back to one.
        visit(id) {
            page.browser.navigate(urlOf(id));
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            wait(page);
        },
        change() {
            page.window.emit('resize');
            wait(page);
        }
    };
}
const others = (session, ...names) => FEATURES.filter((name) => !names.includes(name) && session.states()[name] !== 'CONNECTED');

test('without a fault each page is corrected, and nothing is told', () => {
    for (const kind of Object.keys(PAGES)) {
        const session = open(kind);
        assert.equal(session.isCorrected(), true, kind);
        session.visit('B');
        assert.equal(session.isCorrected(), true, kind);
        assert.deepEqual([session.told, others(session)], [[], []], kind);
        assert.deepEqual(Object.keys(session.states()), FEATURES);
        assert.deepEqual({ ...session.runtime.getStatus().failures }, { context: 0, result: 0, release: 0, callback: 0, policy: 0, report: 0 });
    }
});

// --- loading and connecting ---

const REQUIRED = ['page-target', 'youtube-adapter', 'layout-snapshot', 'feature-capability', 'lifecycle', 'page-signals',
    'mutation-ledger', 'mutation-controller', 'corrections'].map((name) => `src/${name}.js`);
const NEEDED_BY = {
    'src/fullscreen-video-policy.js': ['fullscreenVideo'],
    'src/fullscreen-video.js': ['fullscreenVideo'],
    'src/fullscreen-chat-policy.js': ['fullscreenChat'],
    'src/fullscreen-playlist-policy.js': ['fullscreenPlaylist'],
    'src/fullscreen-panel-policy.js': ['fullscreenPanel'],
    'src/drag-rest-policy.js': ['dragRest'],
    'src/page-order-policy.js': ['pageOrder'],
    'src/panel-below-policy.js': ['panelBelow'],
    'src/side-panel.js': ['panelBelow', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'seekAcross', 'liveBar'],
    'src/fullscreen-controls-policy.js': ['fullscreenControls'],
    'src/fullscreen-grid-policy.js': ['fullscreenGrid'],
    'src/theatre-chat-policy.js': THEATRE,
    'src/watch-column-policy.js': ['watchColumn'],
    'src/chat-fit-policy.js': ['chatFit'],
    'src/chat-fit.js': ['chatFit'],
    'src/entry-wait.js': ['entryWait'],
    'src/landscape-cards-policy.js': ['landscapeCards', 'entryWait'],
    'src/watch-details-policy.js': [...DETAILS, 'landscapeCards', 'entryWait'],
    'src/surface-color.js': [...DETAILS, 'landscapeCards', 'entryWait'],
    'src/native-chat-layout-core.js': ['chatFit', ...DETAILS, 'landscapeCards', 'entryWait'],
    'src/seek-across-policy.js': ['seekAcross', 'liveBar'],
    'src/swipe-exit.js': ['swipeExit'],
    'src/chat-state.js': ['panelBelow', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'seekAcross', 'liveBar', ...THEATRE, 'chatFit', ...DETAILS, 'landscapeCards', 'entryWait'],
    'src/touch-controls-policy.js': [...TOUCH, ...PLACES, 'seekAcross', 'liveBar', ...MENU],
    'src/settings-menu-policy.js': MENU,
    'src/control-places-policy.js': [...PLACES, 'seekAcross', 'liveBar'],
    'src/player-room.js': ['panelBelow', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', ...PLACES, 'seekAcross', 'liveBar', ...MENU, 'fullscreenControls', 'fullscreenGrid'],
    'src/video-content.js': ['panelBelow', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'seekAcross', 'liveBar', ...THEATRE, 'chatFit', ...DETAILS, 'landscapeCards', 'entryWait'],
    'src/settled-correction.js': FEATURES.filter((name) => !['entryWait', 'swipeExit'].includes(name))
};

test('every file is either required or known to be needed by certain features', () => {
    assert.deepEqual([...REQUIRED, ...Object.keys(NEEDED_BY), 'src/content.js'].sort(), [...FILES].sort());
});

for (const [file, lost] of Object.entries(NEEDED_BY)) {
    test(`without ${file} only what needs it is missing`, () => {
        for (const kind of Object.keys(PAGES)) {
            const edit = file === 'src/settled-correction.js' ? { [file]: undefined } : {};
            const session = open(kind, { missing: [file], edit });
            for (const name of FEATURES) {
                assert.equal(session.states()[name], lost.includes(name) ? 'NOT_CONNECTED' : 'CONNECTED', name);
                assert.equal(session.told.includes(`YouTubeNarrowView: FEATURE_NOT_CONNECTED:${name}`), lost.includes(name), name);
            }
            for (const id of ['A', 'B']) {
                session.visit(id);
                session.page.browser.emitDocument('scroll');
                session.wait();
                const isLost = [kind, ...(['menuCentre', 'seekAcross'].includes(kind) ? BUILDS_ON[kind] : [])].some((name) => lost.includes(name));
                assert.equal(isLost ? session.isUntouched() : session.isCorrected(), true, `${kind} ${id}`);
            }
        }
    });
}

test('without a required part it does not start, says which, and touches nothing', () => {
    for (const file of REQUIRED) {
        for (const kind of Object.keys(PAGES)) {
            const { page, told, runtime, listeners, isUntouched } = open(kind, { missing: [file] });
            assert.equal(runtime, undefined, file);
            const [reason] = told.filter((line) => line.startsWith('YouTubeNarrowView: '));
            const name = file.slice(4, -3).split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join('');
            assert.ok(reason.startsWith('YouTubeNarrowView: NOT_STARTED:missing:'), reason);
            assert.ok(reason.split(':').at(-1).split(',').includes(name.replace('YoutubeAdapter', 'Adapter')), reason);
            assert.equal(isUntouched(), true, file);
            assert.deepEqual([page.browser.listenerCount(), page.browser.timers.size, page.browser.frames.size], [listeners, 0, 0], file);
        }
    }
});

test('what fails halfway through its connection leaves no listener and hears of nothing', () => {
    const halfway = {
        chatFit: ['src/chat-fit.js', 'getStatus: correction.getStatus,', "x: (() => { throw new Error('injected'); })(),"],
        entryWait: ['src/entry-wait.js', 'return {\n            tapped,', "x: (() => { throw new Error('injected'); })(),"]
    };
    for (const [name, [file, place, code]] of Object.entries(halfway)) {
        const absent = open('watchColumn', { missing: [file] });
        const session = open('watchColumn', { edit: { [file]: insertAfter(place, code) } });
        assert.equal(session.states()[name], 'NOT_CONNECTED');
        assert.equal(session.page.browser.listenerCount(), absent.page.browser.listenerCount(), name);
        assert.deepEqual(others(session, name), []);
        session.visit('B');
        assert.equal(session.isCorrected(), true, name);
        assert.deepEqual(session.told, [`YouTubeNarrowView: FEATURE_NOT_CONNECTED:${name}`]);
        if (PAGES[name]) assert.equal(open(name, { edit: { [file]: insertAfter(place, code) } }).isUntouched(), true, 'nor does it work on');
    }
});

// --- finding what to observe ---

const throwFor = (name) => `if (name === '${name}' && window.faults('watch')) throw new Error('injected');`;

const FULLSCREEN_PARTS = ['playerControls', 'chatPanel', 'playlistPanel', 'infoPanel'];
test('what one feature needs observed cannot be found: only that one waits, and it comes back', () => {
    const cases = [
        ['function findControlBoxes(root) {', "if (window.faults('watch')) throw new Error('injected');", ['watchColumn', 'channelRow'], 'controls'],
        ['function locatePart(root, name) {', throwFor('title'), ['titleText'], 'title'],
        ['function locatePart(root, name) {', throwFor('chatEntry'), ['entryWait', 'landscapeCards'], 'chatEntry'],
        ['const locatePlayerBox = (root, name) => {', "if (window.faults('watch')) throw new Error('injected');",
            ['fullscreenControls', 'fullscreenGrid', 'panelButtons', 'seekAcross', 'liveBar'], 'playerControls', IN_FULLSCREEN],
        ['function locateChatPanel(root) {', "if (window.faults('watch')) throw new Error('injected');", ['fullscreenChat'], 'chatPanel', IN_FULLSCREEN],
        ['function locatePlaylistPanel(root) {', "if (window.faults('watch')) throw new Error('injected');", ['fullscreenPlaylist'], 'playlistPanel', IN_FULLSCREEN],
        ["const locateInfoPanel = (root) => once(root, 'infoPanel', () => {", "if (window.faults('watch')) throw new Error('injected');", ['fullscreenPanel', 'seekAcross', 'liveBar'], 'infoPanel', IN_FULLSCREEN]
    ];
    for (const [place, code, blind, part, kinds = Object.keys(PAGES)] of cases) {
        for (const kind of kinds) {
            let isBroken = true;
            const session = open(kind, {
                edit: { 'src/youtube-adapter.js': insertAfter(place, code) }, faults: (name) => name === 'watch' && isBroken
            });
            const capabilities = () => session.runtime.getCurrent().capabilities;
            // The parts of the page are not even looked for in fullscreen.
            const isUsed = IN_FULLSCREEN.includes(kind) === FULLSCREEN_PARTS.includes(part);
            for (const name of blind) {
                assert.equal(capabilities()[name].state, 'UNKNOWN');
                if (isUsed) assert.equal(capabilities()[name].reason, `unwatched:${part}`);
            }
            const isOther = FEATURES.filter((name) => !blind.includes(name))
                .some((name) => capabilities()[name].reason.startsWith('unwatched'));
            assert.equal(isOther, false, part);
            // The columns observe nothing of their own, but are planned from the bar, which cannot be read then.
            const isWaiting = blind.includes(kind) || (['menuColumns', 'menuCentre'].includes(kind) && part === 'playerControls');
            assert.equal(isWaiting ? session.isUntouched() : session.isCorrected(), true, `${kind} without ${part}`);
            assert.deepEqual([session.told, others(session)], [[], []], 'which is no failure of a feature');
            isBroken = false;
            session.change();
            assert.equal(session.isCorrected(), true, `${kind} again with ${part}`);
        }
    }
});

test('an observation that is lost later takes the correction back', () => {
    let isBroken = false;
    const session = open('watchColumn', {
        edit: { 'src/youtube-adapter.js': insertAfter('function findControlBoxes(root) {', "if (window.faults('watch')) throw new Error('injected');") },
        faults: (name) => name === 'watch' && isBroken
    });
    assert.equal(session.isCorrected(), true);
    isBroken = true;
    session.change();
    assert.equal(session.isUntouched(), true);
});

test('without the player, the picture and the chat nothing stays corrected, until they are found', () => {
    for (const kind of Object.keys(PAGES)) {
        const session = open(kind);
        const { root } = session.page;
        const { querySelectorAll } = root;
        root.querySelectorAll = () => { throw new Error('injected'); };
        assert.throws(() => session.change(), /injected/);
        assert.equal(session.isUntouched(), true, kind);
        root.querySelectorAll = querySelectorAll;
        session.change();
        assert.equal(session.isCorrected(), true, kind);
        assert.ok(FEATURES.every((name) => session.failedVideos(name) === 0));
    }
});

test('a box of the player that cannot be observed is a failure of all, as nothing would tell its changes', () => {
    let isBroken = false;
    const session = open('watchColumn', {
        edit: { 'src/youtube-adapter.js': insertAfter('const findElements = (name) => (root) =>',
            "name === 'player' && window.faults('box') ? (() => { throw new Error('injected'); })() :") },
        faults: (name) => name === 'box' && isBroken
    });
    isBroken = true;
    assert.throws(() => session.change(), /injected/);
    assert.equal(session.isUntouched(), true);
    isBroken = false;
    session.change();
    assert.equal(session.isCorrected(), true);
});

test('a change that cannot be judged is measured, and one of the player is noticed anyway', () => {
    const session = open('watchColumn', {
        edit: { 'src/youtube-adapter.js': insertAfter('const isInDetails = (node) =>', "window.faults('judge') ? (() => { throw new Error('injected'); })() :") },
        faults: (name) => name === 'judge'
    });
    const { page } = session;
    const before = session.runtime.getStatus().revision;
    page.browser.mutate(page.details, { added: [new FakeElement('span')] });
    assert.ok(session.runtime.getStatus().revision > before);
    session.wait();
    assert.equal(session.isCorrected(), true);
});

// --- notifications, timers and events ---

for (const place of ['context', 'result', 'timer', 'release']) {
    test(`a ${place} that throws takes back that feature only, and the next video is tried again`, () => {
        for (const kind of Object.keys(PAGES)) {
            for (const broken of FEATURES.filter((name) => !['entryWait', 'swipeExit'].includes(name))) {
                let isBroken = false;
                let thrown = 0;
                const session = open(kind, {
                    faults: (name, feature) => name === place && feature === broken && isBroken && (thrown += 1) > 0
                });
                assert.equal(session.isCorrected(), true);
                isBroken = true;
                session.visit('B');
                if (place === 'release') session.visit('A');
                // Only what has something to do has a timer.
                if (place !== 'timer' || broken === kind) assert.equal(thrown > 0, true, `${broken} on ${kind} has run`);
                const isLeftOut = isLostWith(kind, broken) && place !== 'release';
                assert.equal(isLeftOut ? session.isUntouched() : session.isCorrected(), true, `${broken} on ${kind}`);
                assert.equal(session.told.every((line) => line.endsWith(`:${broken}`)), true);
                isBroken = false;
                session.visit('C');
                assert.equal(session.isCorrected(), true, `${broken} on ${kind}, afterwards`);
                assert.ok(FEATURES.every((name) => name === broken || session.failedVideos(name) === 0));
            }
        }
    });
}

test('a listener that throws holds up no event and no other feature', () => {
    const cases = [
        ['chatFit', 'src/chat-fit.js', 'function noteScroll() {', ({ window }) => window.emit('scroll')],
        ['chatFit', 'src/chat-fit.js', 'function noteFocus() {', ({ window }) => window.emit('blur')],
        ['entryWait', 'src/entry-wait.js', 'function touchEnded(path) {', touch],
        ['entryWait', 'src/entry-wait.js', "function animationEnded({ animationName = '' }) {", ({ browser }) => browser.emitDocument('animationend')],
        ['entryWait', 'src/entry-wait.js', 'function tapped(type, on, { pointerId, isTouch }) {', ({ browser }) => browser.emitDocument('click')]
    ];
    function touch({ browser }) {
        browser.emitDocument('touchend', undefined, {
            isTrusted: true, composedPath: () => [],
            preventDefault() { throw new Error('held up'); }, stopPropagation() { throw new Error('held up'); }
        });
    }
    for (const [broken, file, place, emit] of cases) {
        for (const kind of Object.keys(PAGES)) {
            const session = open(kind, { edit: { [file]: insertAfter(place, "throw new Error('injected');") } });
            emit(session.page);
            session.change();
            assert.deepEqual([session.states()[broken], others(session, broken)], ['FAILED_HERE', []], place);
            assert.equal(broken === kind ? session.isUntouched() : session.isCorrected(), true, `${place} on ${kind}`);
            assert.equal(session.runtime.getStatus().failures.callback, 1, 'and is not asked again here');
            emit(session.page);
            assert.equal(session.runtime.getStatus().failures.callback, 1);
        }
    }
});

test('a feature whose own release fails as well is taken back all the same', () => {
    for (const kind of Object.keys(PAGES)) {
        let isBroken = false;
        const session = open(kind, { faults: (name, feature) => ['result', 'release'].includes(name) && feature === kind && isBroken });
        assert.equal(session.isCorrected(), true);
        isBroken = true;
        session.change();
        assert.deepEqual([session.isUntouched(), others(session, kind)], [true, []], kind);
    }
});

// --- writing and restoring ---

// An empty style attribute can stay when taking that away is what has failed.
const isOurs = (element) => /ynv/.test(JSON.stringify(element.attributes));
const TARGET = {
    watchColumn: 'primary', chatFit: 'chat', fullscreenChat: 'chatPanel', fullscreenPlaylist: 'chatPanel', fullscreenPanel: 'chatPanel', pageOrder: 'root', fullscreenVideo: 'video', fullscreenControls: 'controlRow', fullscreenGrid: 'gridButtons'
};

test('a write that throws leaves nothing of it on the page, and counts as a failure', () => {
    for (const [kind, name] of Object.entries(TARGET)) {
        let isBroken = true;
        const session = open(kind, {
            before(page) {
                const { setAttribute } = page[name];
                page[name].setAttribute = (...args) => {
                    if (isBroken) throw new Error('injected');
                    setAttribute(...args);
                };
            }
        });
        assert.deepEqual([session.isUntouched(), session.failedVideos(kind)], [true, 1], kind);
        // Two features have their marks on the watch page itself.
        const isMet = (other) => other === kind || (name === 'root' && other === 'panelBelow');
        assert.ok(FEATURES.every((other) => isMet(other) || session.failedVideos(other) === 0), kind);
        isBroken = false;
        session.visit('B');
        assert.equal(session.isCorrected(), true, kind);
    }
});

test('what cannot be restored now is restored later, and the rest at once', () => {
    for (const [kind, name] of Object.entries(TARGET)) {
        const session = open(kind);
        const element = session.page[name];
        const { removeAttribute } = element;
        const marks = () => Object.keys(element.attributes).filter((key) => key.startsWith('data-ynv')).length;
        element.removeAttribute = () => { throw new Error('injected'); };
        session.page.browser.navigate(HOME);
        assert.ok(marks() > 0, kind);
        assert.doesNotMatch(element.attributes.style ?? '', /ynv/, 'one failure does not keep the rest');
        assert.equal(session.failedVideos(kind), 1, kind);
        element.removeAttribute = removeAttribute;
        session.visit('B');
        assert.equal(session.isCorrected(), true, kind);
        session.page.browser.navigate(HOME);
        assert.equal(isOurs(element), false, kind);
    }
});

// --- three videos ---

test('after three videos a feature stays away until the page is loaded again, and the others go on', () => {
    for (const kind of Object.keys(PAGES)) {
        for (const broken of ['fullscreenVideo', 'watchColumn', 'chatFit', 'titleText']) {
            for (const place of broken === kind ? ['result', 'timer'] : ['result']) {
                let isBroken = true;
                const session = open(kind, { faults: (name, feature) => name === place && feature === broken && isBroken });
                const seen = [];
                for (const id of ['A', 'B', 'C', 'D', 'E']) {
                    session.visit(id);
                    if (id === 'C') isBroken = false; // it would work again
                    seen.push(session.failedVideos(broken));
                    assert.equal(broken === kind ? session.isUntouched() : session.isCorrected(), true, `${broken} on ${kind} ${id}`);
                }
                assert.deepEqual([seen, session.states()[broken], others(session, broken)], [[1, 2, 3, 3, 3], 'RETIRED', []]);
                assert.equal(session.told.filter((line) => line === `YouTubeNarrowView: FEATURE_RETIRED:${broken}`).length, 1);
                assert.equal(open(kind).isCorrected(), true, 'a new page starts anew');
            }
        }
    }
});

test('writes that throw on three videos end in the same, and are not tried on a fourth', () => {
    for (const [kind, name] of Object.entries(TARGET)) {
        let attempts = 0;
        const session = open(kind, { before(page) { page[name].setAttribute = () => { attempts += 1; throw new Error('injected'); }; } });
        ['B', 'C'].forEach(session.visit);
        assert.equal(session.states()[kind], 'RETIRED');
        const before = attempts;
        session.visit('D');
        assert.deepEqual([attempts, session.isUntouched()], [before, true], kind);
    }
});

test('retired by a value it could not take back, it has taken back all the rest', () => {
    const session = open('watchColumn', { faults: () => false });
    const { primary } = session.page;
    const { removeAttribute } = primary;
    for (const id of ['B', 'C', 'D']) {
        primary.removeAttribute = () => { throw new Error('injected'); };
        session.page.browser.navigate(HOME);
        primary.removeAttribute = removeAttribute;
        session.visit(id);
    }
    assert.deepEqual([session.states().watchColumn, isOurs(primary)], ['RETIRED', false]);
});

test('one video counts once, also when it is returned to or played from another list', () => {
    let isBroken = true;
    const session = open('watchColumn', { faults: (name, feature) => name === 'result' && feature === 'watchColumn' && isBroken });
    for (const id of ['A', 'B', 'A', 'B', 'A']) {
        session.visit(id);
        session.page.window.emit('resize');
        session.wait();
    }
    session.page.browser.navigate(`${urlOf('A')}&list=PLother`);
    session.wait();
    assert.deepEqual([session.failedVideos('watchColumn'), session.states().watchColumn], [2, 'FAILED_HERE']);
    isBroken = false;
    session.visit('B');
    assert.equal(session.isCorrected(), true, 'two are not enough');
});

test('what fails where no video is shown counts for none', () => {
    let isBroken = false;
    const session = open('watchColumn', { faults: (name, feature) => name === 'context' && feature === 'watchColumn' && isBroken });
    for (const path of ['', 'feed/subscriptions', 'feed/history', 'results', 'shorts/x']) {
        isBroken = true;
        session.page.browser.navigate(HOME + path);
        isBroken = false;
        session.visit('A');
    }
    assert.equal(session.runtime.getStatus().failures.context, 5);
    assert.deepEqual([session.failedVideos('watchColumn'), session.isCorrected()], [0, true]);
});

test('what is not there, not ready, not measured or not applicable is no failure', () => {
    const session = open('watchColumn');
    const { page } = session;
    const count = () => FEATURES.reduce((sum, name) => sum + session.failedVideos(name), 0);
    for (const id of ['B', 'C', 'D', 'E']) {
        page.browser.navigate(HOME); // not a watch page
        session.wait();
        page.browser.navigate(urlOf(id)); // the page still shows the last video
        session.wait();
        page.root.detach(); // and is built anew
        page.window.emit('resize');
        session.wait();
        page.browser.manager.append(page.root);
        const { getBoundingClientRect } = page.columns;
        page.columns.getBoundingClientRect = () => { throw new Error('not now'); };
        session.visit(id);
        page.columns.getBoundingClientRect = getBoundingClientRect;
        page.change(page.LANDSCAPE); // another layout
        session.wait();
        page.browser.setFullscreen(page.document);
        session.wait();
        page.browser.setFullscreen(null);
        page.change(page.PORTRAIT);
        session.wait();
        assert.equal(session.isCorrected(), true, id);
    }
    assert.deepEqual([count(), session.told, others(session)], [0, [], []]);
});

test('a page that cannot be read in the middle of the work is no failure either', () => {
    for (const kind of Object.keys(PAGES)) {
        let left = 0;
        const session = open(kind, {
            edit: { 'src/youtube-adapter.js': insertAfter('function readIdentity() {', "if (window.faults('identity')) throw new Error('injected');") },
            faults: (name) => name === 'identity' && left > 0 && (left -= 1) >= 0
        });
        for (const id of ['B', 'C', 'D', 'E']) {
            session.page.browser.navigate(urlOf(id));
            session.page.root.attributes['video-id'] = id.repeat(11);
            session.page.window.emit('resize');
            session.page.settle();
            left = 1; // for the first timer
            session.page.browser.runTimers();
            session.change();
            assert.equal(session.isCorrected(), true, `${kind} ${id}`);
        }
        assert.ok(session.runtime.getStatus().failures.callback > 0, 'it was met');
        assert.ok(FEATURES.every((name) => session.failedVideos(name) === 0), kind);
        assert.equal(session.runtime.getStatus().failures.result, 0);
    }
});

// --- judging ---

const POLICY_FILES = {
    dragRest: 'src/drag-rest-policy.js',
    panelBelow: 'src/panel-below-policy.js',
    watchColumn: 'src/watch-column-policy.js', chatFit: 'src/chat-fit-policy.js', fullscreenVideo: 'src/fullscreen-video-policy.js',
    fullscreenChat: 'src/fullscreen-chat-policy.js', fullscreenPlaylist: 'src/side-panel.js', fullscreenPanel: 'src/side-panel.js', pageOrder: 'src/page-order-policy.js', fullscreenControls: 'src/fullscreen-controls-policy.js', fullscreenGrid: 'src/fullscreen-grid-policy.js',
    ...Object.fromEntries(TOUCH.map((name) => [name, 'src/touch-controls-policy.js'])),
    ...Object.fromEntries(PLACES.map((name) => [name, 'src/control-places-policy.js'])),
    seekAcross: 'src/seek-across-policy.js', liveBar: 'src/seek-across-policy.js',
    ...Object.fromEntries(MENU.map((name) => [name, 'src/settings-menu-policy.js']))
};
const breakPolicy = (name) => ({
    [POLICY_FILES[name]]: [...TOUCH, ...MENU].includes(name)
        ? insertAfter('findBlock: (snapshot) =>', "window.faults('policy', FEATURE) ? (() => { throw new Error('SECRET'); })() :")
        : name === 'fullscreenPlaylist' || name === 'fullscreenPanel' // the rules of both are written once
            ? insertAfter('function findBlock(snapshot) {', "if (window.faults('policy', feature)) throw new Error('SECRET');")
        : name === 'dragRest' ? insertAfter('function findBlock({ fullscreen, drag }) {', "if (window.faults('policy')) throw new Error('SECRET');")
        : name === 'panelBelow' ? insertAfter('function findBlock({ clientViewport: view, theatre }) {', "if (window.faults('policy')) throw new Error('SECRET');")
        : name === 'liveBar' ? insertAfter('        findBlock(snapshot) {', "if (window.faults('policy')) throw new Error('SECRET');")
        : insertAfter(name === 'panelButtons' ? 'function findPanelBlock(snapshot) {' : 'function findBlock(snapshot) {', "if (window.faults('policy')) throw new Error('SECRET');")
});

test('a policy that throws is a failure of its feature: told, taken back, and after three videos retired', () => {
    for (const kind of Object.keys(PAGES)) {
        for (const broken of Object.keys(PAGES)) {
            let isBroken = false;
            const session = open(kind, { edit: breakPolicy(broken), faults: (name, feature = broken) => name === 'policy' && feature === broken && isBroken });
            assert.equal(session.isCorrected(), true);
            isBroken = true;
            session.change();
            if (isLostWith(kind, broken) && broken !== kind) session.change(); // what builds on it follows
            assert.equal(isLostWith(kind, broken) ? session.isUntouched() : session.isCorrected(), true, `${broken} on ${kind}`);
            // The rules are only asked where the feature could work.
            if (broken !== kind) continue;
            const reason = () => session.runtime.getCurrent().eligibility[kind].reason;
            assert.deepEqual([reason(), session.states()[kind], session.failedVideos(kind)], ['policy-error', 'FAILED_HERE', 1]);
            assert.deepEqual(session.told, [`YouTubeNarrowView: SUBSCRIBER_FAILED:policy:${kind}`]);
            session.change();
            assert.equal(session.runtime.getStatus().failures.policy, 1, 'told once for each video');
            isBroken = false;
            session.visit('B');
            assert.equal(session.isCorrected(), true, 'a success does not take the count back');
            isBroken = true;
            ['C', 'D'].forEach(session.visit);
            assert.deepEqual([session.states()[kind], session.failedVideos(kind), others(session, kind)], ['RETIRED', 3, []]);
            assert.equal(session.told.at(-1), `YouTubeNarrowView: FEATURE_RETIRED:${kind}`);
            isBroken = false;
            session.visit('E');
            assert.equal(session.isUntouched(), true);
            assert.doesNotMatch(session.told.join(), /SECRET/);
        }
    }
});

test('the same for what decides whether the page can be judged at all', () => {
    const places = { watchColumn: "watchColumn: ({ clientViewport, scroll, elements, overflow, column }) =>", chatFit: 'chatFit: ({ clientViewport, visualViewport, scroll, elements, chatStack, stage }) => {' };
    for (const [kind, place] of Object.entries(places)) {
        const code = "window.faults('evaluate') ? (() => { throw new Error('SECRET'); })() :";
        const session = open(kind, {
            edit: { 'src/feature-capability.js': insertAfter(place, place.endsWith('{') ? `${code} 0;` : code) }, faults: (name) => name === 'evaluate'
        });
        ['B', 'C'].forEach(session.visit);
        assert.equal(session.runtime.getCurrent().capabilities[kind].reason, 'evaluation-error');
        assert.deepEqual([session.isUntouched(), session.states()[kind], others(session, kind)], [true, 'RETIRED', []]);
        assert.doesNotMatch(session.told.join(), /SECRET/);
    }
});

// The other half of it: whatever cannot be read, the rules have an answer.
test('no reading that failed makes a judgement throw, whichever it is', () => {
    const FAILED = [{ status: 'ERROR', errorType: 'TypeError' }, { status: 'INVALID' }, { status: 'MISSING' }, { status: 'UNAVAILABLE' }];
    const findReadings = (value, path = []) => (!value || typeof value !== 'object' ? [] : [
        ...(typeof value.status === 'string' ? [path] : []),
        ...Object.entries(value).flatMap(([name, child]) => findReadings(child, [...path, name]))
    ]);
    for (const kind of Object.keys(PAGES)) {
        const session = open(kind);
        const { window } = session.page;
        const { snapshot, featureApplicability } = session.runtime.getCurrent();
        const readings = findReadings(snapshot);
        assert.ok(readings.length > 20, kind);
        for (const path of readings) {
            for (const failed of FAILED) {
                const changed = structuredClone(snapshot);
                const holder = path.slice(0, -1).reduce((value, name) => value[name], changed);
                holder[path.at(-1)] = { ...failed };
                const capabilities = window.YouTubeNarrowViewFeatureCapability.evaluateCapabilities(changed);
                const eligibility = window.YouTubeNarrowViewFeatureCapability.evaluateEligibility({
                    snapshot: changed, capabilities, featureApplicability, viewportReason: '', policies: window.YouTubeNarrowViewCorrections.POLICIES
                });
                assert.deepEqual([...window.YouTubeNarrowViewFeatureCapability.findFaults({ capabilities, eligibility })], [],
                    `${kind}: ${path.join('.')} ${failed.status}`);
            }
        }
    }
});

// --- leaving ---

test('with a feature left out, turning, fullscreen and another page still undo the others', () => {
    const faults = (name, feature) => name === 'result' && feature === 'titleText';
    const session = open('watchColumn', { faults });
    const { page } = session;
    const steps = [
        [() => page.change(page.LANDSCAPE), () => page.change(page.PORTRAIT)],
        [() => page.browser.setFullscreen(page.document), () => page.browser.setFullscreen(null)],
        [() => page.browser.navigate(HOME), () => session.visit('B')],
        [() => page.window.emit('pagehide'), () => page.window.emit('pageshow')]
    ];
    for (const [leave, back] of steps) {
        assert.equal(session.isCorrected(), true);
        leave();
        session.wait();
        assert.equal(session.isUntouched(), true);
        back();
        session.wait();
    }
    assert.equal(session.isCorrected(), true);
    const picture = open('fullscreenVideo', { faults });
    picture.page.exit();
    assert.equal(picture.isUntouched(), true, 'at once');
    picture.wait();
    picture.page.enter();
    picture.wait();
    assert.equal(picture.isCorrected(), true);
});

test('the state tells names, codes and numbers, and nothing of the page or of the error', () => {
    const session = open('watchColumn', { faults: (name, feature) => name === 'result' && feature === 'chatFit' });
    ['B', 'C'].forEach(session.visit);
    assert.doesNotMatch(JSON.stringify([session.runtime.getStatus().features, session.told]), /AAAA|BBBB|CCCC|injected|youtube\.com/);
});
