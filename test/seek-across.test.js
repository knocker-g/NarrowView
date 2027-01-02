// The seek bar from one end of the screen to the other beside a panel: the mark in the product
// as it is loaded, then the rules, and what the style sheet may match. Where a touch leads to
// is tried in a browser: the page finds the time by itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { FakeElement, allowWrites } = require('./fixtures/fake-browser.js');
const { UPRIGHT, createTouchPage } = require('./fixtures/touch-page.js');
const policy = require('../src/seek-across-policy.js');

const MARK = 'data-ynv-seek-across';
const LIVE_MARK = 'data-ynv-live-bar';
const box = (left, top, width, height) => ({ left, top, width, height });
const BESIDE = { player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] };

function open(place = BESIDE) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(UPRIGHT);
    const told = loadProduct(page.window);
    page.wait();
    page.enter(place);
    page.window.emit('resize');
    page.wait();
    page.window.emit('resize');
    page.wait();
    const { controlBar } = page.buttons ?? {};
    return Object.assign(page, { told, controlBar, isMarked: () => page.root.getAttribute(MARK) === 'active' });
}
const again = (page) => { page.window.emit('resize'); page.wait(); page.window.emit('resize'); page.wait(); };
const bar = (page) => page.player.querySelector('.ytp-chrome-bottom');
const seekBar = (page) => page.player.querySelector('.ytp-progress-bar-container');

test('the mark comes where the bar goes on under a panel, and goes with the panel', () => {
    const page = open();
    const status = () => page.window.YouTubeNarrowViewRuntime.getCurrent().eligibility.seekAcross;
    assert.equal(bar(page).getBoundingClientRect().width > 700, true, 'as wide as the screen');
    assert.equal(page.isMarked(), true, JSON.stringify(status()));
    page.leave();
    page.wait();
    assert.equal(page.isMarked(), false);
    assert.deepEqual(page.told, []);
});

test('without its buttons in their places there is none, as they are where the bar goes', () => {
    const page = open();
    assert.equal(page.isMarked(), true);
    page.player.classes = page.player.classes.filter((name) => name !== 'ytp-delhi-modern');
    again(page);
    assert.equal(page.isMarked(), false);
});

test('that the bar cannot be moved is told by the page, and is noticed', () => {
    const page = open();
    page.browser.changeAttribute(seekBar(page), 'aria-disabled', 'true');
    page.wait();
    assert.equal(page.isMarked(), false);
    page.browser.changeAttribute(seekBar(page), 'aria-disabled', 'false');
    page.wait();
    assert.equal(page.isMarked(), true);
});

test('where it has no effect, or a touch does not reach the bar, everything is as before', () => {
    for (const change of [{ isAcrossEffective: false }, { isBarCovered: true }]) {
        const page = createTouchPage();
        page.lifecycle.destroy();
        [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
        page.arrange(UPRIGHT);
        Object.assign(page.input, change);
        const told = loadProduct(page.window);
        page.wait();
        page.enter(BESIDE);
        for (let count = 0; count < 4; count += 1) { page.window.emit('resize'); page.wait(); }
        assert.equal(page.root.getAttribute(MARK), null);
        const marks = page.marks();
        assert.ok(marks.includes('control-places') && marks.includes('touch-controls'), 'the others stay');
        assert.deepEqual(told, []);
    }
});

// The next video of a playlist, with something on the bar at the moment when it is checked.
function goOnUnder(getCover) {
    const page = open();
    assert.equal(page.isMarked(), true);
    page.input.cover = getCover(page);
    page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    page.wait();
    page.root.attributes['video-id'] = 'BBBBBBBBBBB';
    again(page);
    return { page, under: page.isMarked() };
}
const uncover = (page) => { page.input.cover = null; again(page); return page.isMarked(); };

test('what lay on the bar for a moment and has gone is no reason to stay away from it', () => {
    const { page, under } = goOnUnder(() => new FakeElement('tp-yt-paper-toast'));
    assert.equal(under, false, 'not under it');
    let marks = 0;
    const { setAttribute } = page.root;
    page.root.setAttribute = function (name, value) { if (name === MARK) marks += 1; return setAttribute.call(this, name, value); };
    for (let count = 0; count < 6; count += 1) again(page);
    assert.deepEqual([page.isMarked(), marks], [false, 0], 'not tried while it stays');
    assert.equal(uncover(page), true);
    again(page);
    assert.deepEqual([page.isMarked(), marks, page.told], [true, 1, []]);
});

test('what is of the watch page itself, and lies there, is no passing message', () => {
    const { page, under } = goOnUnder(({ chat }) => chat);
    assert.deepEqual([under, uncover(page)], [false, false]);
});

test('while the page is a picture of itself nothing is told, and nothing is taken away', () => {
    const { page, under } = goOnUnder(({ document }) => document.documentElement);
    assert.deepEqual([under, uncover(page)], [true, true]);
});

test('rules: only what is not of the watch page is waited for, and only until it has gone', () => {
    const under = (isCovered) => snapshotOf({ seekState: { reached: 0, isCovered } });
    const cause = (failure, isCovered) => policy.describeCause(null, [policy.describeFailure(failure, null, under(isCovered))]);
    assert.deepEqual([cause('not-reached', true), cause('not-reached', false), cause('not-reached', null), cause('panel-on-seek-bar', true), cause('button-on-seek-bar', true)], [{}, null, null, null, null]);
    assert.deepEqual([false, true, null].map((isCovered) => policy.findImprovement(under(isCovered), {})), ['uncovered', null, null]);
    const situation = (seekState) => policy.describeSituation(snapshotOf({ seekState }));
    assert.notEqual(situation({ isAcross: false, isCovered: true }), situation({ isAcross: false, isCovered: false }), 'noticed');
    assert.equal(situation({ isCovered: true }), situation({ isCovered: null }), 'nothing is looked for while it works');
});

// --- the rules ---

const MEASURED = { status: 'MEASURED' };
function snapshotOf({ view = [923, 411], player = box(0, 0, 600, 411), chat = box(600, 0, 323, 411), bar: controls = box(12, 327, 899, 72), seekBar: seek = box(12, 384, 899, 6), touch = {}, seekState = {}, above = [], isAutoHidden = false, playlistButton = null, visible = true } = {}) {
    return {
        identity: { rootKey: 1, frameKey: 1 }, clientViewport: { ...MEASURED, width: view[0], height: view[1] }, fullscreen: { ...MEASURED, state: 'DOCUMENT', containsChat: true, containsVideo: true },
        theatre: { isScreenPortrait: view[0] < view[1], screenWidth: view[0] },
        elements: {
            player: { ...MEASURED, rect: player }, controlBar: { ...MEASURED, rect: controls }, nativeChat: { ...MEASURED, rect: chat, computed: {} },
            playlist: { status: 'MISSING' }, infoPanel: { status: 'MISSING' }, playlistButton: { ...MEASURED, rect: playlistButton }
        },
        stage: { chatVisible: { ...MEASURED, value: visible }, chatIframe: { ...MEASURED, rect: chat }, topmost: { ...MEASURED, owner: 'CHAT' } },
        touchControls: { isTouch: true, isSetAside: false, places: 'fullscreen', seekBar: seek, seek: { isSeekable: true, isAcross: true, reached: 2, ...seekState }, ...touch },
        playerParts: { above, isAutoHidden }
    };
}

test('rules: only for a bar that reaches from the player to the other end of the screen', () => {
    const block = (options) => policy.findBlock(snapshotOf(options));
    assert.equal(block(), null);
    assert.equal(block({ touch: { isTouch: false } }), 'no-touch-input');
    assert.equal(block({ view: [411, 923] }), 'not-landscape');
    assert.equal(block({ visible: false }), 'no-panel');
    assert.equal(block({ player: box(0, 0, 923, 411) }), 'panel-not-beside-player');
    assert.equal(block({ chat: box(640, 0, 323, 411) }), 'panel-not-beside-player', 'it slides in');
    assert.equal(block({ bar: box(12, 327, 576, 72) }), 'bar-in-player', 'the page has measured its player itself');
    assert.equal(block({ bar: box(12, 327, 700, 72) }), 'bar-not-across', 'a layout of before');
    assert.equal(block({ bar: box(12, 327, 1200, 72) }), 'bar-not-across');
});

test('rules: a live stream that cannot be moved keeps the whole height, an advertisement moves nothing', () => {
    const block = (options) => policy.findBlock(snapshotOf(options));
    assert.equal(block({ seekState: { isSeekable: false } }), 'not-seekable');
    assert.equal(block({ seekState: { isSeekable: false }, touch: { isSetAside: true } }), null);
    assert.equal(policy.findFailure(snapshotOf({ touch: { isSetAside: true, seekBar: null } })), null);
});

test('rules: whether it works is told by the bar, the panel and the buttons', () => {
    const failure = (options) => policy.findFailure(snapshotOf(options));
    const short = box(600, 0, 323, 371);
    assert.equal(failure({ chat: short }), null);
    assert.equal(failure({ chat: short, seekState: { isAcross: false } }), 'not-effective');
    assert.equal(failure({ chat: short, touch: { seekBar: null } }), 'not-effective');
    assert.equal(failure(), 'panel-on-seek-bar');
    assert.equal(failure({ chat: box(600, 0, 323, 375) }), 'panel-on-seek-bar', 'the last line of a panel belongs to it');
    assert.equal(failure({ chat: short, seekState: { reached: 0 } }), 'not-reached');
    assert.equal(failure({ chat: short, seekState: { reached: 1 } }), null, 'something of another extension at one end');
    assert.equal(failure({ chat: short, seekState: { reached: 0 }, isAutoHidden: true }), null, 'cannot be told while it is hidden');
    assert.equal(failure({ chat: short, above: [box(12, 340, 48, 48)] }), 'button-on-seek-bar');
    assert.equal(failure({ chat: short, above: [box(12, 305, 48, 48)] }), null);
    assert.equal(failure({ chat: short, above: [box(12, 353, 48, 48)], isAutoHidden: true }), null, 'moved out of the screen by the page');
    assert.equal(failure({ chat: short, playlistButton: box(540, 347, 48, 48) }), 'button-on-seek-bar');
});

test('rules: it writes one mark, waits for the places, and forgets a failure beside another panel', () => {
    assert.deepEqual(policy.toOperations(policy.plan()), [{ target: 'watchRoot', kind: 'attribute', name: MARK, value: 'active' }]);
    assert.equal(policy.needs, 'controlPlaces');
    assert.equal(policy.describeScope(snapshotOf()), 'chat');
    assert.equal(policy.describeScope(snapshotOf({ visible: false })), null);
    assert.equal(policy.findStartBlock(snapshotOf({ touch: { places: 'low' } })), 'other-places');
});

test('the button of the playlist is above the bar while that goes across', () => {
    const { POLICIES: [, panels] } = require('../src/control-places-policy.js');
    const planned = (isAcross) => {
        const snapshot = snapshotOf({ playlistButton: box(100, 100, 48, 48), seekState: { isAcross } });
        snapshot.touchControls = { ...snapshot.touchControls, isSized: true, isFolded: false };
        snapshot.panelToggles = { count: 0, pressed: null };
        return panels.plan(snapshot).playlist.place.top;
    };
    assert.equal(planned(false) - planned(true), 42);
});

test('the style sheet asks for the state of the page, for a finger and a landscape, and writes no width of the bar', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/seek-across.css'), 'utf8').replaceAll('\r\n', '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal((css.match(/@media/g) ?? []).length, 1);
    assert.match(css, /@media \(pointer: coarse\) and \(orientation: landscape\)/);
    const all = [...css.matchAll(/^ {4}(\S[^{}]*) \{([^}]*)\}/gm)];
    const [[, live, unseen], ...more] = all.filter(([, selector]) => selector.includes(LIVE_MARK));
    const rules = all.filter(([, selector]) => !selector.includes(LIVE_MARK));
    assert.deepEqual([rules.length, more.length], [10, 0]);
    for (const [, selector, body] of rules) {
        assert.ok(selector.startsWith(`:root:fullscreen ytd-watch-flexy[${MARK}][fullscreen][squeezeback][panel-expanded] `), selector);
        assert.doesNotMatch(selector, /:has\(/);
        // Its width is that which the page has written, and nothing of its own.
        if (/ytp-progress-bar|ytp-chrome-bottom$/.test(selector)) assert.doesNotMatch(body.replace('width: inherit !important;', ''), /width|left|right|scale|transform/);
    }
    // The player ends at its own edge, as the page has it. What is placed by the screen instead goes
    // beyond it, over the panel: the bar, which holds the strip, and the preview, which takes no touch.
    assert.doesNotMatch(css, /overflow/);
    const placed = rules.filter(([, , body]) => /position: fixed/.test(body)).map(([, selector]) => selector.split(':not(.ytp-fullscreen-grid-active)').at(-1));
    assert.deepEqual(placed, [' .ytp-chrome-bottom .ytp-progress-bar-container', ' > .ytp-tooltip.ytp-preview:not(.ytp-text-detail)']);
    // It keeps clear of the bar where that is here: 21, and its own 6.
    assert.match(css, /text-detail\) \{\s*--ynv-preview-bar: 27px;\s*position: fixed/);
    // The bar of a live stream: only where the page says by itself that it cannot be moved.
    assert.ok(live.startsWith(`:root:fullscreen ytd-watch-flexy[${LIVE_MARK}][fullscreen][squeezeback][panel-expanded] `));
    assert.ok(live.endsWith(' .ytp-progress-bar-container[aria-disabled="true"]'));
    for (const name of ['unstarted-mode', 'cued-mode', 'ad-showing', 'ad-interrupting', 'ended-mode', 'ytp-player-minimized', 'ytp-fullscreen-grid-active']) assert.ok(live.includes(`:not(.${name})`), name);
    assert.equal(unseen.trim(), 'visibility: hidden !important;');
    // While a menu is open a touch on what goes beyond the player does nothing either.
    assert.equal(rules.find(([, selector]) => selector.includes('ytp-menu-shown'))[2].trim(), 'pointer-events: none !important;');
    // Raised is the player alone. The box around it holds a picture of the page as wide as the
    // screen too, which would lie on the panel then, and must not keep the player to itself.
    const raised = rules.filter(([, , body]) => /z-index|view-transition/.test(body)).map(([, selector, body]) => [selector.split(' > ').slice(1).join(' > '), body.trim()]);
    assert.deepEqual(raised, [
        ['#full-bleed-container > #player-full-bleed-container', 'view-transition-name: none !important;'],
        ['#full-bleed-container > #player-full-bleed-container > #player-container', 'z-index: 1 !important;']
    ]);
    // The strip that is left open has a ground of its own, down to the edge and out to both ends.
    const [[, ground, body], ...others] = rules.filter(([, selector]) => selector.endsWith('::before'));
    assert.equal(others.length, 0);
    assert.ok(ground.includes('.ytp-fine-scrubbing-enable') && ground.endsWith(' .ytp-fine-scrubbing::before'));
    assert.match(body, /inset: -48px -12px -21px;/);
    assert.doesNotMatch(body, /pointer-events/, 'a touch beside its buttons is not for the panel under it');
    // Nothing here can hide the panel.
    for (const [, selector, body] of rules.filter(([, selector]) => /#panels-full-bleed-container$/.test(selector))) assert.doesNotMatch(body, /opacity|visibility|display|pointer-events/, selector);
    // The page puts the preview, the bar and its buttons back while it shows something else.
    for (const [, selector] of rules.filter(([, , body]) => /position: fixed|bottom: |translate/.test(body))) {
        for (const name of ['ad-showing', 'ad-interrupting', 'ended-mode', 'ytp-player-minimized', 'ytp-fullscreen-grid-active']) assert.ok(selector.includes(`:not(.${name})`), `${name} ${selector}`);
    }
    // What can be touched stays 40, down to the edge of the screen. The bar is counted from that
    // edge, whether the page has lifted the box around it or not.
    const { ACROSS_ABOVE_PX, ACROSS_BELOW_PX } = require('../src/control-places-policy.js');
    assert.deepEqual([ACROSS_ABOVE_PX + ACROSS_BELOW_PX, ACROSS_BELOW_PX + 6 / 2], [40, 24]);
    const [bar] = rules.filter(([, selector]) => selector.endsWith('.ytp-progress-bar-container') && !selector.includes('ytp-menu-shown'));
    assert.deepEqual(bar[2].split(';').map((line) => line.trim()).filter(Boolean), ['position: fixed !important', 'width: inherit !important', `bottom: ${ACROSS_BELOW_PX}px !important`]);
    assert.doesNotMatch(css, /grid-peek/);
    assert.match(css, new RegExp(`ytp-progress-bar-padding \\{\\s*bottom: -${ACROSS_BELOW_PX}px !important;\\s*height: 40px`));
});

// --- a live stream that cannot be moved ---

const [, liveBar] = policy.POLICIES;
const STREAM = { isSeekable: false, isLive: true, isStarted: true, isUnseen: null };

test('live bar: not seen only where the page says both, and never while it shows or loads something else', () => {
    const block = (seekState = {}, rest = {}) => liveBar.findBlock(snapshotOf({ ...rest, seekState: { ...STREAM, ...seekState } }));
    assert.equal(block(), null);
    assert.equal(block({ isLive: false }), 'not-live', 'a video whose bar is not ready');
    assert.equal(block({ isSeekable: true }), 'can-be-moved');
    assert.equal(block({ isStarted: false }), 'not-started');
    assert.equal(block({}, { touch: { isSetAside: true } }), 'page-shows-something-else');
    assert.equal(block({}, { touch: { isTouch: false } }), 'no-touch-input');
    assert.equal(block({}, { view: [411, 923] }), 'not-landscape');
    assert.equal(block({}, { visible: false }), 'no-panel');
    const without = snapshotOf();
    without.touchControls.seek = null;
    assert.equal(liveBar.findBlock(without), 'no-bar');
    assert.equal(liveBar.findBlock(snapshotOf()), 'not-live');
});

test('live bar: it writes one mark, and is taken back where that has no effect', () => {
    assert.deepEqual(liveBar.toOperations(liveBar.plan()), [{ target: 'watchRoot', kind: 'attribute', name: LIVE_MARK, value: 'none' }]);
    const failure = (isUnseen) => liveBar.findFailure(snapshotOf({ seekState: { ...STREAM, isUnseen } }));
    assert.deepEqual([failure(true), failure(null), failure(false)], [null, null, 'not-effective']);
    assert.deepEqual(['not-started', 'page-shows-something-else', 'can-be-moved', 'not-live'].map(liveBar.canChangeQuietly), [true, true, false, false]);
    assert.notEqual(liveBar.describeSituation(snapshotOf({ seekState: STREAM })), liveBar.describeSituation(snapshotOf({ seekState: { ...STREAM, isSeekable: true } })));
});

test('live bar: the page tells later that the stream can be moved, or no longer', () => {
    const page = open();
    const bar = seekBar(page);
    const time = page.player.querySelector('.ytp-time-display');
    const marks = () => [page.root.getAttribute(LIVE_MARK), page.root.getAttribute(MARK)];
    Object.defineProperty(bar, 'computed', { configurable: true, get: () => ({ visibility: page.root.getAttribute(LIVE_MARK) === null ? 'visible' : 'hidden' }) });
    assert.deepEqual(marks(), [null, 'active'], 'a video');
    page.browser.changeAttribute(bar, 'aria-disabled', 'true');
    page.wait();
    assert.deepEqual(marks(), [null, null], 'not known to be live');
    time.classes.push('ytp-live');
    page.browser.changeAttribute(time, 'class', time.classes.join(' '));
    page.wait();
    assert.deepEqual(marks(), ['none', null]);
    page.player.classes.push('ad-showing');
    again(page);
    assert.equal(marks()[0], null, 'an advertisement');
    page.player.classes = page.player.classes.filter((name) => name !== 'ad-showing');
    again(page);
    assert.deepEqual(marks(), ['none', null]);
    for (const name of ['unstarted-mode', 'cued-mode']) {
        page.player.classes.push(name);
        again(page);
        assert.equal(marks()[0], null, name);
        page.player.classes = page.player.classes.filter((each) => each !== name);
        again(page);
        assert.equal(marks()[0], 'none');
    }
    page.browser.changeAttribute(bar, 'aria-disabled', 'false');
    page.wait();
    again(page);
    assert.deepEqual(marks(), [null, 'active'], 'it can be moved now');
    page.leave();
    page.wait();
    assert.deepEqual([marks(), page.told], [[null, null], []]);
});

test('live bar: where the bar is still seen it is given up, and the others stay', () => {
    const page = open();
    page.player.querySelector('.ytp-time-display').classes.push('ytp-live');
    page.browser.changeAttribute(seekBar(page), 'aria-disabled', 'true');
    for (let count = 0; count < 4; count += 1) again(page);
    assert.equal(page.root.getAttribute(LIVE_MARK), null);
    assert.ok(page.marks().includes('control-places'));
    assert.deepEqual(page.told, []);
});

// What says nothing about a video. With each one of a playlist the page's own controls were seen
// until it had come to rest otherwise.
test('the next video: all of the controls stay where they are from its first moment, and are judged anew', () => {
    const MARKS = ['data-ynv-touch-controls', 'data-ynv-open-controls', 'data-ynv-button-hints', 'data-ynv-control-places', 'data-ynv-panel-buttons'];
    const session = open();
    const read = () => [...MARKS.map((name) => session.player.getAttribute(name)), session.controlRow.getAttribute('data-ynv-fullscreen-controls'), session.gridButtons.getAttribute('data-ynv-fullscreen-grid'), session.root.getAttribute('data-ynv-seek-across')];
    const before = read();
    assert.ok(before.every((value) => value !== null), before.join());
    const visit = (id, name) => {
        session.browser.navigate(`https://www.youtube.com/watch?v=${id.repeat(11)}`);
        assert.deepEqual(read(), before, `${name}: the page has only got another address`);
        session.wait();
        assert.deepEqual(read(), before, `${name}: it still names the video before`);
        session.root.attributes['video-id'] = id.repeat(11);
        session.window.emit('resize');
        session.browser.runFrame();
    };
    visit('B', 'the next one');
    assert.deepEqual(read(), before, 'and with the first measurement of it');
    session.wait();
    assert.deepEqual(read(), before);
    // One that cannot be moved: told by the first measurement, not after the page has come to rest.
    seekBar(session).attributes['aria-disabled'] = 'true';
    visit('C', 'a live stream');
    assert.equal(session.root.getAttribute('data-ynv-seek-across'), null);
    assert.deepEqual([session.player.getAttribute('data-ynv-control-places'), session.told], ['fullscreen', []]);
    session.browser.navigate('https://www.youtube.com/');
    assert.ok(read().every((value) => value === null), 'nothing stays when the watch page is left');
});

test('of the next video nothing is taken over that goes by the video itself', () => {
    const { FEATURE, POLICIES: [across, bar] } = require('../src/seek-across-policy.js');
    const video = require('../src/fullscreen-video-policy.js');
    assert.deepEqual([across.FEATURE, across.staysForNextVideo], [FEATURE, true]);
    assert.ok(![bar, video].some(({ staysForNextVideo, isStanding }) => staysForNextVideo || isStanding), 'a hidden seek bar, the shape of the picture');
});
