// The chat beside the fullscreen player, in the product as it is loaded, together with
// what follows it: the picture and the buttons. Synthetic, with the numbers of a device.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');
const policy = require('../src/fullscreen-chat-policy.js');

const FULL = ['previous', 'play', 'next', 'mute', 'time'];
const CLOSED = { player: [0, 36, 923.4, 411.4], chat: [923.4, 60, 402, 596] };

function open({ missing, start = true, panel = {}, before } = {}) {
    const page = createFullscreenPage({ connect: false, controls: { left: FULL }, panel });
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    before?.(page);
    const told = start ? loadProduct(page.window, { missing }) : [];
    const { chat, player, chatPanel, buttons } = page;
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const session = {
        ...page, told, runtime,
        width: () => Math.round(chat.rect[2] * 10) / 10,
        isFilled: () => chat.rect[0] === player.rect[0] && chat.rect[3] === player.rect[3],
        isClean: () => !/ynv/.test(JSON.stringify(chatPanel.attributes)),
        reason: () => runtime.getCurrent().eligibility.fullscreenChat.reason,
        reachable: () => ['subtitles', 'settings', 'exit'].filter(buttons.isReachable).length,
        // The picture in the middle of the player, in its own shape and as large as it can be.
        isPictureRight() {
            const [left, , width, height] = page.box();
            return Math.abs(left - player.rect[1]) < 0.6 && Math.abs(width - player.rect[2]) < 0.6 && Math.abs(width / height - 854 / 480) < 0.01;
        },
        change(overrides) {
            if (overrides) page.arrange(overrides);
            page.window.emit('resize');
            page.wait();
        },
        visit(id) {
            page.browser.navigate(`https://www.youtube.com/watch?v=${id.repeat(11)}&list=PLsecret`);
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            page.wait();
        }
    };
    session.isGood = (width = 323.2) => session.width() === width && session.isFilled() && session.isPictureRight() &&
        session.reachable() === 3 && !buttons.hasOverlap();
    return session;
}
function enter(options) {
    const session = open(options);
    session.enter(options?.at);
    session.wait();
    return session;
}
// The page's own layout for a screen of this size, with the numbers of the device else.
const screen = (width, height, chat = 402) => ({
    view: [width, height], player: [0, 0, width - chat, height], chat: [width - chat, 24, chat, Math.max(596, height)],
    video: [0, 0, width, height] // the page sizes it by the window
});

test('device: without the correction the chat has a gap above it and ends below the screen', () => {
    const { chat, player, width } = enter({ start: false });
    assert.equal(width(), 402);
    assert.equal(chat.rect[0] - player.rect[0], 24);
    assert.equal(Math.round(chat.rect[0] + chat.rect[3] - player.rect[0] - player.rect[3]), 209);
});

test('device: with it the chat fills its side, and player, picture and buttons follow', () => {
    const session = enter();
    assert.equal(session.isGood(), true);
    assert.deepEqual(session.player.rect.map(Math.round), [36, 0, 600, 411]);
    assert.deepEqual(session.told, []);
    assert.equal(session.chat.writes + session.iframe.writes, 0, 'only the box around it is marked');
    const { features } = session.runtime.getStatus();
    assert.ok(['fullscreenChat', 'fullscreenVideo', 'fullscreenControls', 'fullscreenGrid'].every((name) => features[name].failedVideos === 0));
});

test('phones and tablets: about a third, never below 300, never more than the page gives or than half', () => {
    for (const [width, height, chat, own] of [
        [740, 360, 300], [800, 360, 300], [857, 411, 300], [915, 412, 320.3], [1024, 600, 358.4], [1148, 700, 401.8], [1205, 753, 402],
        [1280, 800, 402], [1600, 900, 402], [923, 411, 280, 280], [580, 330, 290]
    ]) {
        const session = enter({ at: screen(width, height, own) });
        assert.equal(session.width(), chat, `${width}x${height}`);
        assert.equal(session.isFilled() && session.isPictureRight(), true, `${width}x${height}`);
        assert.equal(session.reachable(), 3, `${width}x${height}`);
    }
});

test('it goes by the screen and the page only, so nothing leads back', () => {
    const session = enter();
    const writes = () => [session.chatPanel, session.video, session.buttons.controlRow, session.buttons.gridButtons].map((element) => element.writes);
    const before = writes();
    assert.equal(session.chatPanel.writes, 2, 'one value and one mark, once');
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size, session.wait()], [0, 0, 0]);
    session.change();
    session.change();
    assert.deepEqual(writes(), before);
    // What the player does by itself does not move the chat.
    session.panelState.isPlayerFollowing = false;
    session.arrange({ player: [0, 36, 590, 411.4] });
    session.window.emit('resize');
    session.settle();
    assert.equal(session.chatPanel.writes, 2);
});

test('closed, opened, turned, left and entered again', () => {
    const session = enter();
    for (let count = 0; count < 3; count += 1) {
        session.change(CLOSED);
        assert.deepEqual([session.isClean(), session.reason()], [true, 'chat:OFFSCREEN']);
        session.change({});
        assert.equal(session.isGood(), true);
    }
    session.change({ view: [411.4, 923.4], player: [0, 0, 411.4, 231], chat: [0, 231, 411.4, 692] });
    assert.equal(session.isClean(), true, 'upright');
    session.change({});
    assert.equal(session.isGood(), true);
    session.exit();
    assert.equal(session.isClean(), true, 'at once');
    session.wait();
    session.enter();
    session.wait();
    assert.equal(session.isGood(), true);
    assert.deepEqual(session.told, []);
});

test('through a playlist it stays, and a chat that comes late is taken up', () => {
    const session = enter();
    for (const id of ['B', 'C', 'D', 'E', 'F']) {
        session.visit(id);
        assert.equal(session.isGood(), true, id);
    }
    // Still sliding in, which no event tells the end of.
    session.browser.navigate('https://www.youtube.com/watch?v=GGGGGGGGGGG&list=PLsecret');
    session.root.attributes['video-id'] = 'G'.repeat(11);
    session.arrange({ chat: [700, 60, 402, 596] });
    session.window.emit('resize');
    session.settle();
    session.browser.runTimers();
    session.settle();
    assert.deepEqual([session.isClean(), session.reason()], [true, 'panel-not-at-edge']);
    session.arrange({});
    session.wait();
    assert.equal(session.isGood(), true);
});

test('another panel, a video without a chat, a chat that is hidden: the page as it is', () => {
    const other = open();
    other.chat.detach();
    other.root.append(other.chat); // the panel holds something else
    other.enter();
    other.wait();
    assert.equal(other.isClean(), true);
    assert.deepEqual({ ...other.runtime.getCurrent().capabilities.fullscreenChat }, { state: 'UNSUPPORTED', reason: 'chatPanel:MISSING' });
    const none = open();
    none.chat.detach();
    none.enter();
    none.wait();
    assert.deepEqual([none.isClean(), none.reachable()], [true, 3]);
    const hidden = enter();
    hidden.chat.visible = false;
    hidden.change();
    assert.deepEqual([hidden.isClean(), hidden.reason()], [true, 'chat:HIDDEN']);
});

test('a keyboard that makes the window lower does not take the chat back', () => {
    const session = enter();
    const { writes } = session.chatPanel;
    session.change({ view: [923.4, 180] });
    assert.deepEqual([session.width(), session.chatPanel.writes], [323.2, writes]);
});

test('without effect it is taken back and given up, and the buttons are corrected all the same', () => {
    const session = enter({ panel: { isEffective: false } });
    session.change();
    session.change();
    const { writes } = session.chatPanel;
    session.change();
    assert.deepEqual([session.isClean(), session.width(), session.chatPanel.writes], [true, 402, writes]);
    assert.deepEqual([session.reachable(), session.isPictureRight(), session.buttons.hasOverlap()], [3, true, false]);
});

test('each half without the other', () => {
    const files = (name) => [`src/fullscreen-${name}-policy.js`];
    const withoutChat = enter({ missing: files('chat') });
    assert.deepEqual([withoutChat.width(), withoutChat.reachable(), withoutChat.isPictureRight()], [402, 3, true]);
    const withoutControls = enter({ missing: [...files('controls'), ...files('grid')] });
    assert.deepEqual([withoutControls.width(), withoutControls.isFilled(), withoutControls.reachable()], [323.2, true, 0]);
});

test('the frame inside the chat is not asked for', () => {
    const session = enter({ before: ({ iframe }) => {
        for (const name of ['contentDocument', 'contentWindow']) Object.defineProperty(iframe, name, { get() { throw new Error('inside'); } });
    } });
    assert.deepEqual([session.isGood(), session.told], [true, []]);
});

// --- the rules ---

const rect = (left, top, width, height) => ({ status: 'MEASURED', rect: { left, top, width, height } });
function snapshotOf({ view = [923.4, 411.4], panel = rect(521.4, 0, 402, 411.4), chat = rect(521.4, 24, 402, 596), player = rect(0, 0, 521.4, 411.4) } = {}) {
    return {
        clientViewport: { status: 'MEASURED', width: view[0], height: view[1] }, identity: { rootKey: 1, frameKey: 2 },
        elements: { player, chatPanel: panel, nativeChat: chat },
        fullscreen: { status: 'MEASURED', state: 'DOCUMENT', containsChat: true },
        stage: { chatIframe: chat, chatVisible: { value: true } }
    };
}

test('rules: where the chat is left alone', () => {
    const { findBlock, canChangeQuietly, isForeign } = policy;
    assert.equal(findBlock(snapshotOf()), null);
    for (const [change, reason, isQuiet] of [
        [{ view: [411, 923] }, 'not-landscape', false],
        [{ chat: { status: 'MISSING' } }, 'chat:ABSENT', false],
        [{ chat: rect(740, 0, 183, 411.4), panel: rect(740, 0, 183.4, 411.4) }, 'transient:chat', false],
        [{ panel: rect(521.4, 0, 402, 80) }, 'transient:chat', false],
        [{ panel: rect(540, 0, 402, 411.4), chat: rect(540, 24, 402, 596) }, 'panel-not-at-edge', true],
        [{ panel: rect(500, 0, 402, 411.4), chat: rect(500, 24, 402, 596) }, 'panel-not-at-edge', true],
        [{ panel: rect(0, 0, 923.4, 411.4) }, 'panel-not-at-edge', true],
        [{ chat: rect(515, 24, 402, 596) }, 'chat-not-in-panel', true],
        [{ chat: rect(530, 24, 402, 596) }, 'chat-not-in-panel', true],
        [{ chat: rect(521.4, 100, 402, 596) }, 'chat-not-first', true],
        [{ chat: rect(521.4, -9, 402, 596) }, 'chat-not-first', true]
    ]) {
        assert.equal(findBlock(snapshotOf(change)), reason);
        assert.equal(canChangeQuietly(reason), isQuiet, reason);
    }
    assert.deepEqual(['not-landscape', 'chat:COLLAPSED', 'panel-not-at-edge'].map(isForeign), [true, true, false]);
});

test('rules: the width of the page is remembered, and half a pixel is not written', () => {
    const values = policy.plan(snapshotOf());
    assert.deepEqual(values, { own: 402, width: 323.19 });
    const corrected = { panel: rect(600.2, 0, 323.2, 411.4), chat: rect(600.2, 0, 323.2, 411.4), player: rect(0, 0, 600.2, 411.4) };
    assert.deepEqual(policy.plan(snapshotOf({ ...corrected, view: [924, 411.4] }), values), values);
    assert.deepEqual(policy.plan(snapshotOf({ ...corrected, view: [1280, 800] }), values), { own: 402, width: 402 });
    const trial = { values };
    assert.equal(policy.findFailure(snapshotOf(corrected), trial), null);
    for (const [change, reason] of [
        [{ chat: rect(600.2, 24, 323.2, 387.4) }, 'chat-not-filling'], [{ chat: rect(600.2, 0, 323.2, 596) }, 'chat-not-filling'],
        [{ panel: rect(521.4, 0, 402, 411.4), chat: rect(521.4, 0, 402, 411.4) }, 'width-not-effective'],
        [{ player: rect(0, 0, 620, 411.4) }, 'player-under-chat']
    ]) assert.equal(policy.findFailure(snapshotOf({ ...corrected, ...change }), trial), reason);
});

test('the style sheet: only marked boxes of a fullscreen page in landscape, nothing hidden or scaled', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/fullscreen-chat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css.trim(), /^@media \(orientation: landscape\) \{[\s\S]*\}$/);
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*:[^{}]*;/g)].map(([, selector]) => selector.trim());
    assert.equal(selectors.length, 4);
    for (const selector of selectors) {
        assert.ok(selector.startsWith(':root:fullscreen #panels-full-bleed-container[data-ynv-fullscreen-chat]'), selector);
        assert.doesNotMatch(selector, /,/);
    }
    assert.doesNotMatch(css, /(display|visibility|opacity|overflow|scale|zoom|position|transform):/);
});
