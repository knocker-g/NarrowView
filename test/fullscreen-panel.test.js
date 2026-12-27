// Any other panel beside the fullscreen player (the description, what belongs to the video,
// the transcript), in the product as it is loaded, with the picture and the buttons that
// follow it. Synthetic: the page's public style sheet puts all of them into the same box.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, FakeElement } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');
const policy = require('../src/fullscreen-panel-policy.js');
const { classifyInfoState, findCover } = require('../src/side-panel.js');

function open({ panel = {}, missing, before } = {}) {
    const page = createFullscreenPage({ connect: false, controls: { left: ['previous', 'play', 'next', 'mute', 'time'] }, panel: { playlist: true, info: true, ...panel } });
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    before?.(page);
    const told = loadProduct(page.window, { missing });
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const { player, chat, chatPanel, buttons } = page;
    const marks = () => Object.keys(chatPanel.attributes).filter((name) => name.startsWith('data-ynv-')).map((name) => name.slice(20));
    const isPictureWhole = () => {
        const [left, top, width, height] = page.box();
        const [playerTop, playerLeft, playerWidth, playerHeight] = player.rect;
        return left >= playerLeft - 0.6 && left + width <= playerLeft + playerWidth + 0.6 && top >= playerTop - 0.6 && top + height <= playerTop + playerHeight + 0.6;
    };
    page.enter();
    page.wait();
    return Object.assign(page, {
        told, runtime, marks, isPictureWhole,
        after(act) { act?.(); page.window.emit('resize'); page.wait(); },
        reason: (name) => runtime.getCurrent().eligibility[name].reason,
        isGood: (name) => Math.abs(chatPanel.rect[2] - 323.2) < 0.1 && isPictureWhole() && marks().join() === name &&
            ['subtitles', 'settings', 'exit'].every(buttons.isReachable) && (name !== 'chat' || chat.rect[0] === player.rect[0])
    });
}

test('without these rules the panel covers the picture; with them it is whole beside it', () => {
    const without = open({ missing: ['src/side-panel.js'] });
    without.after(without.showInfo);
    assert.equal(without.isPictureWhole(), false);
    const session = open();
    session.after(session.showInfo);
    assert.equal(session.isGood('panel'), true);
    assert.equal(session.info.writes + session.info.children[0].writes, 0, 'only the box around all of them is marked');
    assert.deepEqual(session.told, []);
});

test('chat, playlist, description, chat, nothing: each time the picture has what is left', () => {
    const session = open();
    for (let round = 0; round < 3; round += 1) {
        assert.equal(session.isGood('chat'), true, `chat ${round}`);
        session.after(session.showPlaylist);
        assert.equal(session.isGood('playlist'), true, `playlist ${round}`);
        session.after(session.showInfo);
        assert.equal(session.isGood('panel'), true, `description ${round}`);
        session.after(session.showNone);
        assert.deepEqual([session.marks(), session.isApplied()], [[], false], `nothing ${round}`);
        session.after(session.showInfo);
        assert.equal(session.isGood('panel'), true, `again ${round}`);
        session.after(session.showChat);
    }
    assert.deepEqual(session.told, []);
});

test('a video without a chat and without a playlist is the same', () => {
    const session = open({ before: ({ chat, playlist }) => { chat.detach(); playlist.detach(); } });
    session.after(session.showInfo);
    assert.equal(session.isGood('panel'), true);
});

test('from one to another of these panels nothing is written', () => {
    const session = open();
    session.after(session.showInfo);
    const before = [session.chatPanel.writes, session.video.writes];
    session.after(() => {
        const [old] = session.info.children;
        old.detach();
        session.info.append(new FakeElement('ytd-engagement-panel-section-list-renderer', { rect: [0, 521, 402, 411] }));
    });
    assert.deepEqual([session.isGood('panel'), [session.chatPanel.writes, session.video.writes]], [true, before]);
});

test('while chat or playlist is open too, that one decides', () => {
    const session = open();
    session.after(() => session.showInfo({ isAlone: false, topmost: session.iframe }));
    assert.deepEqual([session.marks(), session.reason('fullscreenPanel')], [['chat'], 'info:BESIDE_CHAT']);
});

test('the advertisements of the page in the same place are left alone', () => {
    const session = open();
    session.info.children[0].append(new FakeElement('ytd-ads-engagement-panel-content-renderer', { rect: [40, 521, 402, 300] }));
    session.after(session.showInfo);
    assert.deepEqual([session.marks(), session.isApplied(), session.reason('fullscreenPanel')], [[], false, 'capability:infoPanel:MISSING']);
});

test('turned, left and entered again it is restored, and comes back', () => {
    const session = open();
    session.after(session.showInfo);
    session.after(() => session.resize([411.4, 923.4]));
    assert.deepEqual(session.marks(), []);
    session.after(() => session.resize([923.4, 411.4]));
    assert.equal(session.isGood('panel'), true);
    session.exit();
    session.wait();
    assert.deepEqual([session.marks(), session.isApplied()], [[], false]);
    session.enter();
    session.after(session.showInfo);
    assert.equal(session.isGood('panel'), true);
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size], [0, 0]);
});

test('without effect it is taken back and nothing goes on', () => {
    const session = open({ panel: { isEffective: false } });
    session.after(session.showInfo);
    assert.deepEqual([session.marks(), session.browser.timers.size, session.browser.frames.size], [[], 0, 0]);
});

test('rules: what is open, and which of them counts', () => {
    const snapshot = (rect, stage = {}) => ({
        clientViewport: { status: 'MEASURED', width: 923, height: 411 }, fullscreen: { status: 'MEASURED', state: 'DOCUMENT', containsChat: true },
        elements: { nativeChat: { status: 'NOT_RENDERED', rect: null }, playlist: { status: 'NOT_RENDERED', rect: null }, infoPanel: { status: 'MEASURED', rect: { top: 0, height: 411, ...rect } } },
        stage: { chatIframe: { status: 'MISSING' }, chatVisible: { value: null }, info: { status: 'MEASURED', isVisible: true, topmost: { status: 'MEASURED', owner: 'INFO' }, ...stage } }
    });
    const place = { left: 521, width: 402 };
    assert.equal(classifyInfoState(snapshot(place)), 'OPEN');
    assert.equal(classifyInfoState(snapshot(place, { isVisible: false })), 'HIDDEN');
    assert.equal(classifyInfoState(snapshot(place, { status: 'ERROR' })), 'UNKNOWN');
    assert.equal(classifyInfoState(snapshot({ left: 923, width: 402 })), 'OFFSCREEN');
    assert.equal(findCover(snapshot(place)).name, 'info');
    assert.deepEqual([place, { left: 300, width: 402 }, { left: 823, width: 100 }].map((box) => policy.findBlock(snapshot(box))), [null, 'panel-not-at-edge', 'transient:info']);
});

test('the style sheet: only the marked box of a fullscreen page in landscape, and nothing hidden', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/fullscreen-panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css.trim(), /^@media \(orientation: landscape\) \{/);
    const selectors = [...css.replace(/^\s*@media[^{]*\{/, '').matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) => selector.trim());
    assert.equal(selectors.length, 2);
    for (const selector of selectors) assert.ok(selector.startsWith(':root:fullscreen #panels-full-bleed-container[data-ynv-fullscreen-panel]'), selector);
    assert.doesNotMatch(css, /display|opacity|overflow|transform|zoom|scale|pointer-events|touch-action|chat/);
});
