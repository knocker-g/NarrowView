// Leaving fullscreen by a finger drawn down: in the product as it is loaded, with touches as a
// browser tells them. Each event is frozen, so to stop or to change one would throw. The one
// that may be kept from the page above the player counts how often that happens.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProduct, insertAfter } = require('./fixtures/product-page.js');
const { FakeElement, allowWrites } = require('./fixtures/fake-browser.js');
const { UPRIGHT, createTouchPage } = require('./fixtures/touch-page.js');
const { RULE, findBlock, findDoubt, createSwipeExit } = require('../src/swipe-exit.js');

const FULL = { player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4], chat: [923.4, 0, 402, 411.4] };
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function open({ answer = () => Promise.resolve(), hasApi = true, place = FULL, edit = {}, faults = () => false } = {}) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(UPRIGHT);
    page.window.getComputedStyle = ((original) => (element) => ({ overflowY: element.overflowY ?? 'visible', ...original?.(element) }))(page.window.getComputedStyle);
    page.video.attributes.class = 'html5-main-video';
    page.window.innerWidth = 923;
    page.window.innerHeight = 411;
    const calls = [];
    if (hasApi) page.document.exitFullscreen = () => { calls.push(1); return answer(page); };
    page.window.faults = faults;
    const told = loadProduct(page.window, { edit });
    page.wait();
    page.enter(place);
    page.window.emit('resize');
    page.wait();
    const send = (type, target, points, changed, timeStamp, isTrusted = true) => {
        const list = (all) => Object.freeze(all.map(([clientX, clientY]) => Object.freeze({ clientX, clientY })));
        for (const listener of listenersOf(page, type)) listener(Object.freeze({ type, target, touches: list(points), changedTouches: list(changed), timeStamp, isTrusted, composedPath: () => [] }));
    };
    // points: where the finger goes, 20 ms apart.
    const swipe = (points, { target = page.video, step = 20, hold = 0, isTrusted = true, before = null } = {}) => {
        send('touchstart', target, [points[0]], [points[0]], 0, isTrusted);
        let at = hold;
        for (const point of points.slice(1)) send('touchmove', target, [point], [point], at += step);
        before?.();
        send('touchend', target, [], [points.at(-1)], at + 5);
        return calls.length;
    };
    return Object.assign(page, { told, calls, send, swipe });
}
const listenersOf = (page, type) => page.browser.listenersOf(type);
const DOWN = [[300, 100], [300, 140], [302, 190], [303, 230]];

test('a clear swipe down leaves fullscreen once, by the standard call', async () => {
    const page = open();
    assert.equal(page.swipe(DOWN), 1);
    assert.equal(page.swipe(DOWN), 1, 'the browser has not answered yet');
    await settle();
    page.leave();
    page.wait();
    assert.equal(page.swipe(DOWN), 1, 'not on the normal page');
    page.enter(FULL);
    page.window.emit('resize');
    page.wait();
    assert.equal(page.swipe(DOWN), 2);
    assert.deepEqual(page.told, []);
});

test('what is no clear swipe down leaves everything as it is', () => {
    const page = open();
    const cases = {
        tap: [[300, 100]], trembling: [[300, 100], [303, 108]], short: [[300, 100], [300, 130]], 'just too short': [[300, 100], [300, 149]],
        slanted: [[300, 100], [380, 180], [440, 240]], sideways: [[300, 100], [500, 110]], up: [[300, 300], [300, 100]],
        'taken back': [[300, 100], [300, 260], [300, 200]], 'from the upper edge': [[300, 10], [300, 200]]
    };
    for (const [name, points] of Object.entries(cases)) assert.equal(page.swipe(points), 0, name);
    assert.equal(page.swipe(DOWN, { hold: 600 }), 0, 'held in one place first');
    assert.equal(page.swipe(DOWN, { isTrusted: false }), 0, 'not of a finger');
    assert.equal(page.swipe(DOWN, { step: 200 }), 1, 'slow, but moving from the beginning');
});

test('a second finger, a cancelled touch and what is left of them are none', () => {
    const page = open();
    const [a, b] = [[300, 100], [300, 250]];
    page.send('touchstart', page.video, [a], [a], 0);
    page.send('touchstart', page.video, [a, [500, 100]], [[500, 100]], 5);
    page.send('touchmove', page.video, [b, [500, 250]], [b], 40);
    page.send('touchend', page.video, [b], [[500, 250]], 50);
    page.send('touchmove', page.video, [[300, 350]], [[300, 350]], 60);
    page.send('touchend', page.video, [], [[300, 350]], 70);
    assert.equal(page.calls.length, 0);
    page.send('touchstart', page.video, [a], [a], 100);
    page.send('touchmove', page.video, [b], [b], 140);
    page.send('touchcancel', page.video, [], [b], 150);
    page.send('touchend', page.video, [], [b], 160);
    assert.equal(page.calls.length, 0);
    assert.equal(page.swipe(DOWN), 1, 'the next one is a new one');
});

test('on a control, a list, the menu, an advertisement or something of another extension it is theirs', () => {
    const page = open();
    const { player } = page;
    const add = (tag, options = {}, parent = player) => parent.append(allowWrites(new FakeElement(tag, options)));
    const list = add('div', { classes: ['ytp-some-list'], attributes: { class: 'ytp-some-list' } });
    Object.assign(list, { overflowY: 'auto', scrollHeight: 900, clientHeight: 100 });
    const targets = {
        'fullscreen button': player.querySelector('.ytp-fullscreen-button'), 'seek bar': player.querySelector('.ytp-progress-bar-container'),
        'on a list': add('div', {}, list), 'a role': add('div', { attributes: { role: 'slider', class: 'ytp-x' } }), 'another extension': add('div', {}, add('div', { id: 'someone', attributes: {} })),
        chat: page.chat, page: page.root
    };
    for (const [name, target] of Object.entries(targets)) assert.equal(page.swipe(DOWN, { target }), 0, name);
    for (const name of ['ad-showing', 'ad-interrupting', 'ended-mode', 'ytp-fullscreen-grid-active', 'ytp-menu-shown', 'ytp-unified-seek-active', 'ytp-fine-scrubbing-enable']) {
        page.setClass(name, true);
        assert.equal(page.swipe(DOWN), 0, name);
        page.setClass(name, false);
    }
    page.setClass('ytp-delhi-modern', false);
    assert.equal(page.swipe(DOWN), 0, 'a player that is not known');
    page.setClass('ytp-delhi-modern', true);
    page.menu.open();
    assert.equal(page.swipe(DOWN), 0, 'menu open');
    page.menu.close();
    assert.equal(page.swipe(DOWN), 1);
});

// The page leaves .ytp-drag on its seek bar once the strip of pictures has been opened, until the
// next ordinary drag. What it does in truth is told by its player and by where the finger came down.
test('what the page leaves behind on its seek bar keeps no swipe back, and no touch from the page', () => {
    const page = open();
    const { player } = page;
    const bar = player.querySelector('.ytp-progress-bar-container');
    bar.classes.push('ytp-drag');
    for (const name of ['ytp-fine-scrubbing-enable', 'ytp-unified-seek-active']) {
        page.setClass(name, true);
        assert.equal(page.swipe(DOWN), 0, `${name}: the page still seeks`);
        assert.equal(press(page, player), false, name);
        page.setClass(name, false);
    }
    assert.equal(page.swipe(DOWN, { target: bar }), 0, 'a finger on the bar itself');
    assert.equal(press(page, bar), false, 'nor does the page take that one for its own swipe');
    assert.equal(press(page, player), true, 'the page has the touch on the picture');
    assert.equal(page.swipe(DOWN), 1);
});

// What the page above the player gets of a finger that comes down. Returns whether it does.
function press(page, target, { pointerType = 'touch', isTrusted = true, isPrimary = true } = {}) {
    let stopped = 0;
    const event = Object.freeze({ type: 'pointerdown', target, pointerType, isTrusted, isPrimary, stopPropagation: () => { stopped += 1; } });
    for (const { type, listener, options } of page.player.listeners ?? []) {
        assert.deepEqual([type, structuredClone(options)], ['pointerdown', { passive: true }]);
        listener(event);
    }
    return stopped === 0;
}

test('the page does not hear above its player of a finger on something else than the picture', () => {
    const page = open();
    const { player } = page;
    const button = player.querySelector('.ytp-fullscreen-button');
    const bar = player.querySelector('.ytp-progress-bar-container');
    assert.equal(player.listeners.length, 1);
    assert.deepEqual([press(page, page.video), press(page, button), press(page, bar)], [true, false, false]);
    page.menu.open();
    assert.deepEqual([press(page, page.video), press(page, page.menu.list)], [false, false], 'over the menu and beside it');
    page.menu.close();
    assert.equal(press(page, page.video), true);
    for (const [name, isPassed] of [['ytp-unified-seek-active', false], ['ytp-fine-scrubbing-enable', false], ['ad-showing', true], ['ended-mode', true], ['ytp-fullscreen-grid-active', true]]) {
        page.setClass(name, true);
        assert.deepEqual([press(page, page.video), press(page, button)], [isPassed, isPassed], name);
        page.setClass(name, false);
    }
    page.setClass('ytp-delhi-modern', false);
    assert.equal(press(page, button), true, 'a player that is not known is left alone');
    page.setClass('ytp-delhi-modern', true);
    const add = (options, parent = player) => parent.append(allowWrites(new FakeElement('div', options)));
    const list = add({ classes: ['ytp-some-list'], attributes: { class: 'ytp-some-list' } });
    Object.assign(list, { overflowY: 'auto', scrollHeight: 900, clientHeight: 100 });
    assert.equal(press(page, add({}, list)), false, 'a list');
    assert.equal(press(page, add({}, add({ id: 'someone' }))), false, 'of another extension');
    assert.equal(press(page, button, { pointerType: 'mouse' }), true);
    assert.equal(press(page, button, { isTrusted: false }), true);
    assert.deepEqual(page.told, []);
});

test('another finger goes with the first one', () => {
    const page = open();
    const button = page.player.querySelector('.ytp-fullscreen-button');
    assert.deepEqual([press(page, button), press(page, page.video, { isPrimary: false })], [false, false]);
    assert.deepEqual([press(page, page.video), press(page, button, { isPrimary: false })], [true, true]);
});

test('the player is listened to in fullscreen only, once, and another one instead of it', () => {
    const page = open();
    const again = () => { page.window.emit('resize'); page.wait(); };
    const [{ listener }] = page.player.listeners;
    let count = 0;
    const { addEventListener } = page.player;
    page.player.addEventListener = function add(...all) { count += 1; return addEventListener.apply(this, all); };
    again();
    again();
    page.player.addEventListener = addEventListener;
    assert.deepEqual([page.player.listeners.length, page.player.listeners[0].listener === listener, count], [1, true, 0]);
    const { fullscreenElement } = page.document;
    page.document.fullscreenElement = null;
    assert.equal(press(page, page.player.querySelector('.ytp-fullscreen-button')), true, 'left without a word yet');
    page.document.fullscreenElement = fullscreenElement;
    page.leave();
    assert.equal(page.player.listeners.length, 0, 'before anything is measured');
    page.wait();
    assert.equal(page.player.listeners.length, 0);
    page.enter(FULL);
    again();
    assert.equal(page.player.listeners.length, 1);
    page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    assert.equal(page.player.listeners.length, 0, 'another video');
    page.root.attributes['video-id'] = 'BBBBBBBBBBB';
    again();
    assert.equal(page.player.listeners.length, 1);
    page.setClass('ytp-delhi-modern', false);
    again();
    assert.equal(page.player.listeners.length, 0, 'a player that is not known');
});

test('the menu opened, or the bar moved, while the finger was down', () => {
    const page = open();
    assert.equal(page.swipe(DOWN, { before: () => page.menu.open() }), 0);
    page.menu.close();
    assert.equal(page.swipe(DOWN, { before: () => page.setClass('ytp-unified-seek-active', true) }), 0);
    page.setClass('ytp-unified-seek-active', false);
    assert.equal(page.swipe(DOWN, { before: () => page.setClass('ytp-fine-scrubbing-enable', true) }), 0);
    page.setClass('ytp-fine-scrubbing-enable', false);
    assert.equal(page.swipe(DOWN), 1);
});

test('turned, left or on another player since the finger came down: nothing', () => {
    const page = open();
    assert.equal(page.swipe(DOWN, { before: () => { page.window.innerWidth = 411; page.window.innerHeight = 923; } }), 0, 'turned');
    page.window.innerWidth = 923;
    page.window.innerHeight = 411;
    assert.equal(page.swipe(DOWN, { before: () => page.leave() }), 0, 'the browser was faster');
    page.enter(FULL);
    page.window.emit('resize');
    page.wait();
    assert.equal(page.swipe(DOWN, { before: () => page.browser.navigate(`https://www.youtube.com/watch?v=${'B'.repeat(11)}`) }), 0, 'another video');
    assert.equal(page.swipe(DOWN), 0, 'which is not measured yet');
});

test('the same where no event has told of it: two fingers at once, or another screen or player at the end', () => {
    const page = open();
    const [a, b] = [[300, 100], [300, 250]];
    page.send('touchstart', page.video, [a, [500, 100]], [a, [500, 100]], 0);
    page.send('touchend', page.video, [], [b, [500, 250]], 90);
    assert.equal(page.calls.length, 0, 'both came and went together');
    page.send('touchstart', page.video, [a], [a], 100);
    page.send('touchmove', page.video, [b, [500, 100]], [b], 140);
    page.send('touchend', page.video, [], [b], 190);
    assert.equal(page.calls.length, 0, 'the second one is seen in a move');
    assert.equal(page.swipe(DOWN, { before: () => { page.document.fullscreenElement = null; } }), 0, 'left');
    const other = open();
    const { fullscreenElement } = other.document;
    other.document.fullscreenElement = other.video;
    assert.equal(other.swipe(DOWN, { before: () => { other.document.fullscreenElement = fullscreenElement; } }), 0, 'another element');
    const last = open();
    const { children } = last.player.parentNode;
    assert.equal(last.swipe(DOWN, { before: () => { children.splice(children.indexOf(last.player), 1); } }), 0, 'another player');
});

test('a browser that refuses is told of, and asked twice at most until fullscreen begins anew', async () => {
    for (const answer of [() => Promise.reject(new Error('no')), () => { throw new Error('no'); }]) {
        const page = open({ answer });
        for (const expected of [1, 2, 2, 2]) {
            assert.equal(page.swipe(DOWN), expected);
            await settle();
        }
        page.leave();
        page.wait();
        page.enter(FULL);
        page.window.emit('resize');
        page.wait();
        assert.equal(page.swipe(DOWN), 3);
        await settle();
        assert.deepEqual(page.told, [], 'an answer, not a failure of the program');
    }
});

test('a browser without the call, or one that answers with nothing', async () => {
    const without = open({ hasApi: false });
    assert.equal(without.swipe(DOWN), 0);
    const silent = open({ answer: () => undefined });
    assert.equal(silent.swipe(DOWN), 1);
    await settle();
    assert.equal(silent.swipe(DOWN), 2, 'answered, and still in fullscreen');
});

test('another video while the finger is down ends it, and the next touch counts again', () => {
    const page = open();
    const next = () => {
        page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
        page.root.attributes['video-id'] = 'BBBBBBBBBBB';
        page.window.emit('resize');
        page.wait();
    };
    assert.equal(page.swipe(DOWN, { before: next }), 0);
    assert.equal(page.swipe(DOWN), 1);
    assert.deepEqual(page.told, []);
});

test('a fault of the swipe leaves the others alone, and one of the seek bar leaves the swipe', () => {
    let broken = null;
    const page = open({
        place: { player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] },
        edit: {
            'src/youtube-adapter.js': insertAfter('function describeSwipeStart({ target }) {', "if (window.faults('page')) throw new Error('SECRET');"),
            'src/swipe-exit.js': insertAfter('function begin(event) {', "if (window.faults('own')) throw new Error('SECRET');")
        },
        faults: (name) => name === broken
    });
    const again = () => { for (let turn = 0; turn < 2; turn += 1) { page.window.emit('resize'); page.wait(); } };
    const isAcross = () => page.root.getAttribute('data-ynv-seek-across') === 'active';
    const states = () => Object.entries(page.window.YouTubeNarrowViewRuntime.getStatus().features).filter(([, { state }]) => state !== 'CONNECTED').map(([name, { state }]) => `${name}:${state}`);
    again();
    assert.equal(isAcross(), true);
    const failed = 'YouTubeNarrowView: SUBSCRIBER_FAILED:callback:swipeExit';
    broken = 'page';
    assert.equal(page.swipe(DOWN), 0);
    again();
    assert.deepEqual([isAcross(), page.told, states()], [true, [failed], []], 'what cannot be read now can be later');
    assert.equal(press(page, page.player.querySelector('.ytp-fullscreen-button')), true, 'what it cannot judge it leaves to the page');
    assert.equal(page.told.pop(), failed);
    again();
    broken = 'own';
    assert.equal(page.swipe(DOWN), 0);
    broken = null;
    again();
    assert.deepEqual([isAcross(), page.told, states()], [true, [failed, failed], ['swipeExit:FAILED_HERE']]);
    assert.equal(page.swipe(DOWN), 0, 'not again with this video');
    const other = open({
        place: { player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] },
        edit: { 'src/seek-across-policy.js': insertAfter('function findBlock(snapshot) {', "throw new Error('SECRET');") }
    });
    assert.equal(other.root.getAttribute('data-ynv-seek-across'), null);
    assert.equal(other.swipe(DOWN), 1);
    assert.deepEqual(other.told, ['YouTubeNarrowView: SUBSCRIBER_FAILED:policy:seekAcross']);
});

test('the page is asked once for a touch, not while the finger moves', () => {
    const listeners = {};
    const asked = [];
    const stage = {};
    const document = { fullscreenElement: stage, exitFullscreen: () => { asked.push('leave'); } };
    let told = null;
    const swipes = [];
    createSwipeExit({
        window: { document, get innerWidth() { asked.push('width'); return 923; }, get innerHeight() { asked.push('height'); return 411; } },
        adapter: { describeSwipeStart: () => { asked.push('start'); return { block: null, player: 7 }; }, describeSwipeEnd: () => ({ block: null, player: 7 }), resolve: () => ({ nodeId: 7, element: 'player' }) },
        lifecycle: { listen: (target, type, listener, options) => { if (target === 'player') return () => {}; assert.deepEqual(options, { capture: true, passive: true }); listeners[type] = listener; return () => {}; }, subscribe: (subscriber) => { told = subscriber; }, report: (send) => send() },
        onSwipe: (result, detail) => swipes.push([result, detail])
    });
    assert.deepEqual(Object.keys(listeners), ['touchstart', 'touchmove', 'touchend', 'touchcancel']);
    const at = (y) => [{ clientX: 300, clientY: y }];
    listeners.touchstart({ touches: at(100), isTrusted: true, timeStamp: 0 });
    assert.deepEqual(asked, [], 'not measured yet');
    told.result({ snapshot: { elements: { player: { nodeId: 7 } } }, featureApplicability: { swipeExit: 'APPLICABLE' }, eligibility: { swipeExit: { state: 'ELIGIBLE' } } });
    listeners.touchstart({ touches: at(100), isTrusted: true, timeStamp: 0 });
    const before = asked.length;
    for (let y = 102; y < 260; y += 2) listeners.touchmove({ touches: at(y), timeStamp: y });
    assert.equal(asked.length, before);
    listeners.touchend({ touches: [], changedTouches: at(260), timeStamp: 300 });
    assert.equal(asked.filter((what) => what === 'start').length, 1);
    assert.equal(asked.at(-1), 'leave');
    assert.deepEqual(swipes[0], ['swiped', { x: 0, y: 160, ms: 300 }]);
});

test('another player in the place of the first is guarded instead of it', () => {
    let told = null;
    const heard = [];
    createSwipeExit({
        window: { document: { exitFullscreen() {} } },
        adapter: { resolve: () => ({ nodeId: now, element: now }) },
        lifecycle: { listen: (target, type) => { if (type !== 'pointerdown') return () => {}; heard.push(`on ${target}`); return () => heard.push(`off ${target}`); }, subscribe: (subscriber) => { told = subscriber; }, report: (send) => send() }
    });
    let now = 7;
    const measured = () => told.result({ snapshot: { elements: { player: { nodeId: now } } }, featureApplicability: { swipeExit: 'APPLICABLE' }, eligibility: { swipeExit: { state: 'ELIGIBLE' } } });
    measured();
    measured();
    now = 8;
    measured();
    assert.deepEqual(heard, ['on 7', 'off 7', 'on 8']);
});

test('rules: 12 of 100 of the height and never less than 48', () => {
    const doubt = (y, more = {}) => findDoubt({ x: 0, y, farthest: y, height: 411, ...more });
    assert.deepEqual([doubt(49), doubt(50)], ['too-short', null]);
    assert.deepEqual([doubt(47, { height: 300 }), doubt(48, { height: 300 })], ['too-short', null]);
    assert.deepEqual([doubt(109, { height: 915 }), doubt(110, { height: 915 })], ['too-short', null]);
    assert.deepEqual([doubt(90, { x: 61 }), doubt(90, { x: -60 })], ['too-slanted', null]);
    assert.deepEqual([doubt(100, { farthest: 126 }), doubt(100, { farthest: 125 })], ['taken-back', null]);
    assert.deepEqual([RULE.share, RULE.least, RULE.slope, RULE.back, RULE.edge], [0.12, 48, 1.5, 0.8, 24]);
    const page = { fullscreen: { state: 'DOCUMENT' }, touchControls: { isTouch: true, isKnown: true } };
    assert.equal(findBlock(page), null);
    assert.equal(findBlock({ ...page, fullscreen: { state: 'ELEMENT' } }), 'not-in-fullscreen');
    assert.equal(findBlock({ ...page, touchControls: { isTouch: false } }), 'no-touch-input');
    assert.equal(findBlock({ ...page, touchControls: { isTouch: true, isKnown: false } }), 'unknown-look');
});
