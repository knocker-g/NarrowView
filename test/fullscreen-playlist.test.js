// The playlist beside the fullscreen player, in the product as it is loaded, together with
// the picture and the buttons that follow it. Synthetic: the page's public style sheet puts
// chat and playlist into the same box, and its script opens one of them at a time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, FakeElement } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');
const policy = require('../src/fullscreen-playlist-policy.js');
const { classifyPlaylistState, findCover, findWidth } = require('../src/side-panel.js');

const FULL = ['previous', 'play', 'next', 'mute', 'time'];

function open({ panel = {}, before } = {}) {
    const page = createFullscreenPage({ connect: false, controls: { left: FULL }, panel: { playlist: true, ...panel } });
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    before?.(page);
    const told = loadProduct(page.window);
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const { player, chat, playlist, chatPanel, buttons } = page;
    const settleAfter = (act) => { act?.(); page.window.emit('resize'); page.wait(); };
    const marks = () => Object.keys(chatPanel.attributes).filter((name) => name.startsWith('data-ynv-')).map((name) => name.slice(20));
    return {
        ...page, told, runtime, marks, settleAfter,
        reason: (name) => runtime.getCurrent().eligibility[name].reason,
        // The picture in the middle of what the panel leaves, in its shape and as large as it can be.
        isPictureRight() {
            const [left, top, width, height] = page.box();
            const middle = player.rect[0] + player.rect[3] / 2;
            return Math.abs(left - player.rect[1]) < 0.6 && Math.abs(width - player.rect[2]) < 0.6 &&
                Math.abs(width / height - 854 / 480) < 0.01 && Math.abs(top + height / 2 - middle) < 0.6;
        },
        isGood(element, name) {
            return Math.abs(element.rect[2] - 323.2) < 0.1 && element.rect[0] === player.rect[0] && element.rect[3] === player.rect[3] &&
                this.isPictureRight() && marks().join() === name && ['subtitles', 'settings', 'exit'].every(buttons.isReachable);
        },
        isPlaylistGood() { return this.isGood(playlist, 'playlist'); },
        isChatGood() { return this.isGood(chat, 'chat'); }
    };
}
function enter(options) {
    const session = open(options);
    session.enter();
    session.settleAfter(() => session.showPlaylist());
    return session;
}

test('the playlist gets the place of the chat, and picture and buttons stay beside it', () => {
    const session = enter();
    assert.equal(session.isPlaylistGood(), true);
    assert.deepEqual(session.told, []);
    assert.equal(session.playlist.writes, 0, 'only the box around it is marked');
    assert.equal(session.runtime.getStatus().features.fullscreenPlaylist.failedVideos, 0);
});

test('a video without a chat of its own is the same', () => {
    const session = enter({ before: ({ chat }) => chat.detach() });
    assert.equal(session.isPlaylistGood(), true);
    assert.equal(session.reason('fullscreenChat'), 'capability:nativeChat:MISSING');
});

test('chat, playlist, chat, neither: each time the picture has what is left', () => {
    const session = open();
    session.enter();
    session.wait();
    for (let round = 0; round < 4; round += 1) {
        assert.equal(session.isChatGood(), true, `chat ${round}`);
        session.settleAfter(session.showPlaylist);
        assert.equal(session.isPlaylistGood(), true, `playlist ${round}`);
        session.settleAfter(session.showNone);
        assert.deepEqual([session.marks(), session.isApplied()], [[], false], `neither ${round}`);
        session.settleAfter(session.showPlaylist);
        assert.equal(session.isPlaylistGood(), true, `again ${round}`);
        session.settleAfter(session.showChat);
    }
    assert.deepEqual(session.told, []);
});

test('from one to the other the picture is never left without its correction', () => {
    const session = open();
    session.enter();
    session.wait();
    const seen = [];
    session.page.onLayout = () => seen.push(session.isApplied());
    session.settleAfter(session.showPlaylist);
    assert.ok(seen.length > 0 && seen.every(Boolean), JSON.stringify(seen));
});

test('while both are open the chat decides, and nothing that the playlist does has an effect', () => {
    const session = open();
    session.enter();
    session.settleAfter(() => session.showPlaylist({ isAlone: false, topmost: session.iframe }));
    assert.deepEqual([session.marks(), session.reason('fullscreenPlaylist')], [['chat'], 'playlist:BESIDE_CHAT']);
    assert.equal(session.isPictureRight(), true);
    const writes = () => [session.chatPanel.writes, session.video.writes];
    const before = writes();
    session.playlist.attributes.collapsed = '';
    session.settleAfter();
    session.settleAfter(() => session.place(session.playlist, [700, 90, 100, 20]));
    session.settleAfter(() => session.playlist.detach());
    assert.deepEqual([writes(), session.marks()], [before, ['chat']]);
});

test('nor does what the chat does while only the playlist is open', () => {
    const session = enter();
    const before = [session.chatPanel.writes, session.video.writes];
    session.settleAfter(() => session.iframe.detach());
    session.settleAfter(() => session.chat.detach());
    assert.deepEqual([session.isPlaylistGood(), [session.chatPanel.writes, session.video.writes]], [true, before]);
});

test('turned, left, entered again and on another video it is restored and comes back', () => {
    const session = enter();
    session.settleAfter(() => session.resize([411.4, 923.4]));
    assert.deepEqual(session.marks(), [], 'upright');
    session.settleAfter(() => session.resize([923.4, 411.4]));
    assert.equal(session.isPlaylistGood(), true);
    for (const id of ['B', 'C', 'D', 'E', 'F']) {
        session.browser.navigate(`https://www.youtube.com/watch?v=${id.repeat(11)}&list=PLsecret`);
        // The width says nothing about a video. The page has one relayout less for it to follow.
        assert.deepEqual(session.marks(), ['playlist'], 'it stays');
        session.root.attributes['video-id'] = id.repeat(11);
        session.settleAfter();
        assert.equal(session.isPlaylistGood(), true, id);
    }
    session.exit();
    assert.deepEqual([session.marks(), session.isApplied()], [[], false], 'at once');
    session.wait();
    session.enter();
    session.settleAfter(session.showPlaylist);
    assert.equal(session.isPlaylistGood(), true);
});

test('another panel, a playlist elsewhere, a closed or a hidden one: the page as it is', () => {
    const cases = {
        // Comments or the description, in the same box.
        another: ({ playlist, chatPanel, place }) => {
            place(playlist, null);
            chatPanel.append(new FakeElement('ytd-engagement-panel-section-list-renderer', { rect: [36, 521.4, 402, 411.4] }));
        },
        elsewhere: ({ playlist, root }) => { playlist.detach(); root.append(playlist); },
        closed: ({ playlist }) => { playlist.attributes.collapsed = ''; },
        hidden: ({ playlist }) => { playlist.checkVisibility = () => false; },
        gone: ({ playlist }) => playlist.detach()
    };
    for (const [name, change] of Object.entries(cases)) {
        const session = open();
        session.enter();
        session.settleAfter(() => { session.showPlaylist(); change(session); });
        assert.deepEqual([session.marks(), session.isApplied(), session.told], [[], false, []], name);
    }
});

test('without effect it is taken back and given up, and nothing goes on', () => {
    const session = enter({ panel: { isEffective: false } });
    assert.deepEqual(session.marks(), []);
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size], [0, 0]);
});

test('rules: what the panel is, and which of the two counts', () => {
    const measured = (rect) => ({ status: 'MEASURED', rect: { top: 0, height: 411, ...rect } });
    const snapshot = (change = {}) => ({
        clientViewport: { status: 'MEASURED', width: 923, height: 411 }, fullscreen: { status: 'MEASURED', state: 'DOCUMENT', containsChat: true },
        elements: { nativeChat: { status: 'NOT_RENDERED', rect: null }, playlist: measured({ left: 521, width: 402 }), playlistPanel: measured({ left: 521, width: 402 }), ...change.elements },
        stage: { chatIframe: { status: 'MISSING' }, chatVisible: { value: null }, playlist: { status: 'MEASURED', isVisible: true, isCollapsed: false, topmost: { status: 'MEASURED', owner: 'PLAYLIST' }, ...change.playlist } }
    });
    const stateOf = (change) => classifyPlaylistState(snapshot(change));
    assert.equal(stateOf(), 'OPEN');
    assert.equal(stateOf({ playlist: { isCollapsed: true } }), 'COLLAPSED');
    assert.equal(stateOf({ playlist: { isVisible: false } }), 'HIDDEN');
    assert.equal(stateOf({ playlist: { isVisible: null } }), 'OPEN', 'a browser that cannot tell');
    assert.equal(stateOf({ playlist: { status: 'ERROR' } }), 'UNKNOWN');
    assert.equal(stateOf({ elements: { playlist: { status: 'AMBIGUOUS', rect: null } } }), 'UNKNOWN');
    assert.equal(stateOf({ elements: { playlist: measured({ left: 923, width: 402 }) } }), 'OFFSCREEN');
    assert.equal(stateOf({ elements: { playlist: measured({ left: 521, width: 0 }) } }), 'COLLAPSED');
    assert.equal(stateOf({ elements: { playlistPanel: undefined } }), 'ABSENT', 'not read');
    assert.equal(findCover(snapshot()).name, 'playlist');
    assert.deepEqual(findCover(snapshot({ playlist: { isCollapsed: true } })), { name: null, block: 'chat:NOT_DISPLAYED' });
    const blockOf = (change) => policy.findBlock(snapshot(change));
    assert.equal(blockOf(), null);
    assert.equal(blockOf({ elements: { playlistPanel: measured({ left: 300, width: 402 }) } }), 'panel-not-at-edge');
    assert.equal(blockOf({ elements: { playlist: measured({ left: 480, width: 402 }) } }), 'playlist-not-in-panel');
    assert.equal(blockOf({ elements: { playlist: measured({ left: 800, width: 100 }) } }), 'transient:playlist');
    assert.deepEqual([740, 923, 1205, 580].map((width) => Math.round(findWidth({ width }, 402))), [300, 323, 402, 290]);
    assert.equal(findWidth({ width: 923 }, 280), 280);
});

test('the style sheet: only the marked box of a fullscreen page in landscape, and nothing hidden', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/fullscreen-playlist.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css.trim(), /^@media \(orientation: landscape\) \{/);
    const selectors = [...css.replace(/^\s*@media[^{]*\{/, '').matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) => selector.trim());
    assert.equal(selectors.length, 3);
    for (const selector of selectors) {
        assert.ok(selector.startsWith(':root:fullscreen #panels-full-bleed-container[data-ynv-fullscreen-playlist]'), selector);
    }
    assert.doesNotMatch(css, /display|visibility|opacity|overflow|transform|zoom|scale|pointer-events|touch-action|chat/);
});

test('rules: when it does not apply, what it remembers and what counts as a failure', () => {
    const box = (left, top, width, height) => ({ status: 'MEASURED', rect: { left, top, width, height } });
    const at = ({ view = { width: 923, height: 411 }, panel = box(521, 0, 402, 411), playlist = panel, player = box(0, 0, 521, 411) } = {}) => ({
        clientViewport: view, identity: { rootKey: 1 }, elements: { player, playlist, playlistPanel: panel, nativeChat: { status: 'MISSING' } },
        stage: { playlist: { status: 'MEASURED', isVisible: true, isCollapsed: false } }
    });
    assert.equal(policy.findBlock(at()), null);
    assert.equal(policy.findBlock(at({ view: { width: 923, height: 923 } })), 'not-landscape');
    assert.equal(classifyPlaylistState(at({ panel: { status: 'MISSING' }, playlist: box(521, 0, 402, 411) })), 'ABSENT');

    // Its own width cannot be seen any more once it is corrected.
    const first = policy.plan(at({ view: { width: 1000, height: 411 }, panel: box(660, 0, 340, 411) }));
    assert.deepEqual(first, { own: 340, width: 340 });
    const wide = at({ view: { width: 1200, height: 411 }, panel: box(900, 0, 300, 411) });
    assert.deepEqual(policy.plan(wide, { own: 402, width: 350 }), { own: 402, width: 402 });

    const values = { own: 402, width: 323 };
    const fits = { panel: box(600, 0, 323, 411), player: box(0, 0, 600, 411) };
    const failure = (changes) => policy.findFailure(at({ ...fits, ...changes }), { values });
    assert.equal(failure({}), null);
    assert.equal(failure({ playlist: box(600, 8, 323, 403) }), 'playlist-not-filling');
    assert.equal(failure({ playlist: box(600, 0, 323, 300) }), 'playlist-not-filling');
    assert.equal(failure({ playlist: box(600, 0, 300, 411) }), 'width-not-effective');
    assert.equal(failure({ player: box(0, 0, 700, 411) }), 'player-under-playlist');

    // Closing it or turning the screen is not a failure of the correction.
    assert.deepEqual(['not-landscape', 'playlist:COLLAPSED', 'panel-not-at-edge'].map(policy.isForeign), [true, true, false]);
});
