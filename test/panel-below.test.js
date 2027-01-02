// A panel in fullscreen on a screen held upright: below the picture instead of beside it. The
// mark in the product as it is loaded, then the rules, and what the style sheet may match.
// What the page makes of it is tried in a browser: it lays out and measures by itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { UPRIGHT, TURNED, createTouchPage } = require('./fixtures/touch-page.js');
const policy = require('../src/panel-below-policy.js');
const video = require('../src/fullscreen-video-policy.js');
const { isBelow } = require('../src/side-panel.js');
const { isUpright, findNarrow, findGridPlace } = require('../src/player-room.js');
const chatPolicy = require('../src/fullscreen-chat-policy.js');

const MARK = 'data-ynv-panel-below';
const box = (left, top, width, height) => ({ left, top, width, height });
const near = (a, b) => Math.abs(a - b) < 0.01;

function open({ isFinger = true, place = UPRIGHT } = {}) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(place);
    page.input.isFinger = isFinger;
    const told = loadProduct(page.window);
    page.wait();
    return Object.assign(page, { told, isMarked: () => page.root.getAttribute(MARK) === 'active' });
}

test('the mark is there before any panel is, and is not written again', () => {
    const page = open();
    assert.equal(page.isMarked(), true);
    const { setAttribute, removeAttribute } = page.root;
    const seen = [];
    page.root.setAttribute = (name, value) => { if (name === MARK) seen.push(name); setAttribute(name, value); };
    page.root.removeAttribute = (name) => { if (name === MARK) seen.push(name); removeAttribute(name); };
    page.arrange(TURNED);
    page.window.emit('resize');
    page.wait();
    page.enter();
    page.wait();
    page.leave();
    page.wait();
    page.browser.navigate(`https://www.youtube.com/watch?v=${'B'.repeat(11)}`);
    page.root.attributes['video-id'] = 'B'.repeat(11);
    page.window.emit('resize');
    page.wait();
    assert.deepEqual([page.isMarked(), seen, page.told], [true, [], []]);
});

test('with a mouse there is none, and on another page it is gone', () => {
    assert.equal(open({ isFinger: false }).isMarked(), false);
    const page = open();
    page.browser.navigate('https://www.youtube.com/');
    assert.equal(page.isMarked(), false);
});

// --- the rules ---

const MEASURED = { status: 'MEASURED' };
const PLAYER = box(0, 0, 411, 231);
const PANEL = box(0, 231, 411, 526);
// The page has put the picture into the middle of the whole screen.
const OLD = box(0, 263, 411, 231);

function snapshotOf({ view = [411, 757], isScreenPortrait = true, isPanelBelow = true, fullscreen = 'DOCUMENT', isTouch = true, screenHeight = null, player = PLAYER, chat = PANEL, picture = OLD, size = [1920, 1080], ...elements } = {}) {
    return {
        identity: { rootKey: 1, frameKey: 1 }, clientViewport: { ...MEASURED, width: view[0], height: view[1] }, fullscreen: { ...MEASURED, state: fullscreen, containsChat: true, containsVideo: true },
        theatre: { ...MEASURED, isTouch, isPanelBelow, isScreenPortrait, screenHeight },
        elements: {
            player: { ...MEASURED, rect: player }, video: { ...MEASURED, rect: picture }, chatPanel: { ...MEASURED, rect: chat },
            nativeChat: { ...MEASURED, rect: chat, computed: {} }, playlist: { status: 'MISSING' }, infoPanel: { status: 'MISSING' }, ...elements
        },
        stage: {
            chatVisible: { ...MEASURED, value: true }, chatIframe: { ...MEASURED, rect: chat }, topmost: { ...MEASURED, owner: 'CHAT' },
            video: {
                ...MEASURED, position: 'absolute', left: picture.left, top: picture.top, objectFit: 'contain', objectPosition: '50% 50%', intrinsicWidth: size[0], intrinsicHeight: size[1],
                clientWidth: picture.width, clientHeight: picture.height, decorated: false, transformed: false
            }
        }
    };
}

test('rules: held upright, also while a keyboard is there, and never by the screen alone', () => {
    const held = (width, height, isScreenPortrait = null, screenWidth = 411) => isUpright({ clientViewport: { width, height }, theatre: { isScreenPortrait, screenWidth } });
    assert.deepEqual([held(411, 757), held(800, 1280), held(411, 411)], [true, true, true]);
    assert.deepEqual([held(411, 380, true), held(540, 380, true)], [true, true], 'a keyboard');
    assert.deepEqual([held(411, 380), held(411, 380, false)], [false, false], 'not told, or on its side');
    assert.equal(held(541, 380, true), false, 'a phone that tells of the same screen however it is held');
    assert.deepEqual([held(800, 666, true, 800), held(800, 666, false, 1280)], [true, false], 'a keyboard on a wider screen');
    assert.equal(isUpright({ clientViewport: { width: 923, height: 411 } }), false);
    assert.deepEqual([isBelow(snapshotOf()), isBelow(snapshotOf({ isPanelBelow: false })), isBelow(snapshotOf({ fullscreen: 'NONE' })),
        isBelow(snapshotOf({ view: [757, 411], isScreenPortrait: false }))], [true, false, false, false]);
});

test('rules: it stays away without a finger and without room, and not for a keyboard', () => {
    const { findBlock } = policy;
    assert.equal(findBlock(snapshotOf()), null);
    assert.equal(findBlock(snapshotOf({ isTouch: false })), 'no-touch-input');
    assert.equal(findBlock(snapshotOf({ view: [411, 439] })), 'no-room');
    assert.equal(findBlock(snapshotOf({ view: [411, 440] })), null);
    assert.equal(findBlock(snapshotOf({ view: [411, 394] })), null, 'a keyboard');
    assert.equal(findBlock(snapshotOf({ view: [360, 385], screenHeight: 740 })), null, 'and one that leaves more height than width');
    assert.equal(findBlock(snapshotOf({ view: [360, 385], screenHeight: 430 })), 'no-room');
    assert.equal(findBlock(snapshotOf({ view: [757, 411] })), null, 'on its side it has no effect');
});

test('rules: whether it works is told only while a panel is in its place', () => {
    const { findFailure } = policy;
    assert.equal(findFailure(snapshotOf()), null);
    assert.equal(findFailure(snapshotOf({ player: box(0, 0, 9, 757), chat: box(9, 0, 402, 757) })), 'player-not-widened');
    assert.equal(findFailure(snapshotOf({ chat: box(0, 200, 411, 557) })), 'panel-not-below');
    assert.equal(findFailure(snapshotOf({ chat: box(0, 231, 411, 600) })), 'panel-outside-screen');
    assert.equal(findFailure(snapshotOf({ chat: box(0, 231, 430, 526) })), 'panel-outside-screen');
    assert.equal(findFailure(snapshotOf({ chat: box(250, 231, 411, 526) })), null, 'it slides in');
    const wrong = { chat: box(8, 560, 395, 460) };
    assert.equal(findFailure(snapshotOf(wrong)), 'panel-outside-screen');
    assert.equal(findFailure(snapshotOf({ ...wrong, chatPanel: { status: 'MISSING' } })), null, 'the page has not moved it yet');
    assert.equal(findFailure(snapshotOf({ ...wrong, fullscreen: 'NONE' })), null);
    assert.equal(findFailure(snapshotOf({ ...wrong, view: [757, 411], isScreenPortrait: false })), null);
    assert.equal(findFailure(snapshotOf({ nativeChat: { status: 'MISSING' }, player: box(0, 0, 9, 757) })), null, 'no panel');
});

test('rules: the picture goes into the player above the panel, whatever its shape', () => {
    for (const [size, player, expected] of [
        [[1920, 1080], PLAYER, box(0.17, 0, 410.67, 231)],
        [[1080, 1920], box(0, 0, 411, 340), box(109.88, 0, 191.25, 340)],
        [[1080, 1080], box(0, 0, 411, 340), box(35.5, 0, 340, 340)]
    ]) {
        const snapshot = snapshotOf({ size, player, chat: box(0, player.height, 411, 757 - player.height) });
        assert.deepEqual([video.findBlock(snapshot), video.findStartBlock(snapshot)], [null, null], size.join());
        const { place, ...values } = video.plan(snapshot);
        assert.equal(place, 'below');
        for (const [name, value] of Object.entries(expected)) assert.ok(near(values[name], value), `${size} ${name} ${values[name]}`);
        assert.deepEqual(video.plan(snapshot, { place, ...values }), { place, ...values });
    }
    // Also where the page has put it above the panel, but into another player.
    assert.equal(video.findStartBlock(snapshotOf({ picture: box(200, 100, 9, 5) })), null);
    assert.equal(video.findStartBlock(snapshotOf({ picture: box(0, 0, 411, 231) })), 'picture-of-the-page');
});

test('rules: the picture is left where the panel is not below, and beside a panel as before', () => {
    const { findBlock, plan } = video;
    assert.equal(findBlock(snapshotOf({ isPanelBelow: false })), 'not-landscape');
    assert.equal(findBlock(snapshotOf({ nativeChat: { status: 'MISSING' } })), 'chat:ABSENT');
    assert.equal(findBlock(snapshotOf({ player: box(0, 0, 411, 757) })), 'player-not-shrunk');
    assert.equal(findBlock(snapshotOf({ chat: box(0, 200, 411, 557) })), 'chat-not-below-player');
    const beside = snapshotOf({ view: [757, 411], isScreenPortrait: false, player: box(0, 0, 457, 411), chat: box(457, 0, 300, 411), picture: box(13, 0, 731, 411) });
    assert.deepEqual([findBlock(beside), plan(beside).place], [null, 'active']);
    // The width that a panel gets beside the player is not for a phone with its keyboard open.
    assert.equal(chatPolicy.findBlock(snapshotOf({ view: [411, 394], chat: box(9, 0, 402, 394) })), 'not-landscape');
});

test('rules: what has another place in a narrow player, and where the recommendations go', () => {
    const at = (width, height = 348) => findNarrow({ width, height });
    assert.deepEqual([at(464), at(463.9), at(372), at(371.9), at(368), at(367.9), at(276), at(276, 325)],
        ['', 'volume', 'volume', 'volume title', 'volume title', 'volume title time', 'volume title time', 'volume time']);
    const room = (width) => ({ left: 12, right: 12 + width, bottom: 348, width, height: 348 });
    assert.deepEqual(findGridPlace(room(576), 'fullscreen'), { left: null, bottom: 238 });
    assert.deepEqual(findGridPlace(room(276), 'fullscreen'), { left: 240, bottom: 182 });
    // Beside the button for the volume, which is over the margin by up to 8.
    assert.deepEqual([findGridPlace(room(336), 'low'), findGridPlace(room(392), 'low')], [{ left: 164, bottom: 299 }, { left: 212, bottom: 299 }]);
    // As high as the buttons beside it are, unless those are still on their way.
    const row = (top) => ({ left: 0, top, width: 48, height: 48 });
    assert.deepEqual([193, 190, 250].map((top) => findGridPlace(room(576), 'fullscreen', 48, row(top)).bottom), [241, 238, 238]);
    assert.equal(findGridPlace(room(276), 'fullscreen', 48, row(193)).bottom, 185);
});

test('the style sheet: only with the mark, under a finger, and while the page has a panel open in fullscreen', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/panel-below.css'), 'utf8').replaceAll('\r\n', '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const media = [...css.matchAll(/@media ([^{]+)\{/g)].map(([, query]) => query.trim());
    assert.equal(media.length, 2);
    for (const query of media.flatMap((all) => all.split(', '))) assert.match(query, /^\(pointer: coarse\) and \((orientation: portrait|max-device-aspect-ratio: 1\/1)\)/);
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*:[^{}]*)\}/g)].map(([, selector, body]) => [selector.replace(/@media[^{]*\{/, '').trim(), body]);
    assert.ok(rules.length > 8);
    for (const [selector, body] of rules) {
        assert.ok(selector.startsWith(`:root:fullscreen ytd-watch-flexy[${MARK}][fullscreen][squeezeback][panel-expanded]`), selector);
        assert.doesNotMatch(selector, /:has\(|movie_player|ytp-|video/, 'the player arranges itself');
        assert.doesNotMatch(body, /display: none|visibility|opacity|transform|scale|overflow|(?:^|[\s;])(?:left|top|inset):/, selector);
    }
    const [, height] = /flex: 0 0 (min\(.*\)) !important/.exec(css);
    assert.match(height, /^min\(45vh, max\(var\(--ynv-below-least\), calc\(100vw \* var\(--ytd-watch-flexy-height-ratio, \.5625\) \/ var\(--ytd-watch-flexy-width-ratio, 1\)\)\)\)$/);
});

test('the style sheets and the rules tell in the same way how the screen is held', () => {
    const read = (name) => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
    const [, limit] = /const NARROW_PX = (\d+);/.exec(read('player-room.js'));
    const screen = '(max-device-aspect-ratio: 1/1)';
    const upright = ['(orientation: portrait)', `${screen} and (max-width: ${limit}px)`, `${screen} and (min-device-width: ${limit}.02px)`];
    const finger = upright.map((query) => `(pointer: coarse) and ${query}`).join(', ');
    for (const [name, query, value] of [['panel-below.css', finger, MARK], ['fullscreen-video.css', finger, 'data-ynv-fullscreen-fit="below"'],
        ['fullscreen-grid.css', upright.join(', '), 'data-ynv-fullscreen-grid="upright"']]) {
        const [before, after] = read(name).replace(/\/\*[\s\S]*?\*\//g, '').split(`@media ${query} {`);
        assert.ok(after?.includes(value), name);
        assert.ok(!before.includes(value), name);
        assert.ok([...after.matchAll(/^ {4}:root[^{]*\{/gm)].every(([rule]) => rule.includes(value)), name);
    }
});
