// Where the controls of the player are under a finger, and the buttons of the chat and the
// playlist, in the product as it is loaded. The page is synthetic; the style sheet is
// judged in a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { UPRIGHT, TURNED, createTouchPage } = require('./fixtures/touch-page.js');
const { POLICIES: [places, panels] } = require('../src/control-places-policy.js');

const BESIDE = { player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] };
const ALONE = { player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4], chat: [923.4, 60, 402, 596] };
const urlOf = (id) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;
const TOUCH = ['touch-controls', 'open-controls', 'button-hints'];

function open({ missing, edit, before, hasList = false } = {}) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    allowWrites(page.listButton);
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(UPRIGHT);
    before?.(page);
    const told = loadProduct(page.window, { missing, edit });
    page.wait();
    if (hasList) page.setPlaylist(true);
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const read = (name) => page.buttons.read(page.player.querySelector(`.ytp-${name}`));
    return Object.assign(page, {
        told, runtime, read,
        kind: () => page.player.getAttribute('data-ynv-control-places'),
        panelsOf: () => page.player.getAttribute('data-ynv-panel-buttons'),
        grid: () => page.gridButtons.getAttribute('data-ynv-fullscreen-grid'),
        row: () => page.controlRow.getAttribute('data-ynv-fullscreen-controls'),
        // The main ones, from the edges of what is seen of the player.
        main: () => Object.fromEntries(['play-button', 'prev-button', 'next-button', 'settings-button', 'subtitles-button', 'mute-button', 'time-wrapper', 'fullscreen-button']
            .map((name) => { const { left, top } = read(name); return [name, [Math.round(left), Math.round(top)]]; })),
        change(overrides) {
            if (overrides) page.arrange(overrides);
            page.window.emit('resize');
            page.wait();
        },
        go(overrides) {
            page.enter(overrides);
            page.wait();
        },
        visit(id) {
            page.browser.navigate(urlOf(id));
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            page.wait();
        },
        blockOf: (name) => runtime.getCurrent().eligibility[name].reason
    });
}
// As the P6-2R layout has it, without any place of its own.
function assertFallback(session, text) {
    assert.deepEqual([session.kind(), session.panelsOf()], [null, null], text);
    assert.deepEqual(session.marks().filter((name) => TOUCH.includes(name)), TOUCH, text);
    assert.deepEqual([session.buttons.hasOverlap(), ['subtitles', 'settings', 'exit'].every(session.buttons.isReachable)], [false, true], text);
}

test('upright and in fullscreen: each arrangement, by the part of the player that is seen', () => {
    const session = open();
    assert.deepEqual([session.kind(), session.value('--ynv-places-width'), session.value('--ynv-places-height')], ['page', '387.4px', '231.4px']);
    session.go(BESIDE);
    assert.deepEqual([session.kind(), session.value('--ynv-places-width'), session.value('--ynv-places-height')], ['fullscreen', '576px', '411.4px']);
    const { left, width } = session.read('play-button');
    assert.equal(left + width / 2, 300, 'the middle beside the chat');
    session.leave();
    session.wait();
    assert.equal(session.kind(), 'page');
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size, session.wait()], [0, 0, 0]);
    assert.deepEqual(session.told, []);
});

test('in a player with little width something has another place, and only in that arrangement', () => {
    const session = open();
    const narrow = () => session.player.getAttribute('data-ynv-places-narrow');
    assert.equal(narrow(), null, 'the page');
    session.go(BESIDE);
    assert.equal(narrow(), null, 'a room of 576');
    const beside = (width, height) => session.change({ view: [width + 300, height], player: [0, 0, width, height], video: [0, 0, width, height], chat: [width, 0, 300, height] });
    for (const [width, height, expected] of [[487.9, 411, 'volume'], [489, 411, null], [395, 411, 'volume title'], [380, 411, 'volume title time'], [300, 340, 'volume title time'], [330, 320, 'volume time']]) {
        beside(width, height);
        assert.deepEqual([session.kind(), narrow()], ['fullscreen', expected], `${width}x${height}`);
    }
    beside(400, 290);
    assert.deepEqual([session.kind(), narrow(), session.panelsOf()], [null, null, null], 'too low');
    session.leave();
    session.wait();
    assert.deepEqual([session.kind(), narrow(), session.told], ['page', null, []]);
});

test('held upright in fullscreen: that of the page where buttons are folded away, otherwise that of fullscreen', () => {
    const session = open({ hasList: true });
    session.go({ ...UPRIGHT, player: [0, 0, 411.4, 231.4], video: [0, 0, 411.4, 231.4], chat: [0, 231.4, 411.4, 508.6] });
    assert.deepEqual([session.kind(), session.player.getAttribute('data-ynv-places-narrow')], ['low', null]);
    const { left, top } = session.buttons.read(session.listButton);
    const exit = session.read('fullscreen-button');
    assert.deepEqual([Math.round(left - exit.left), Math.round(top - exit.top)], [0, -48], 'the playlist right above the button for fullscreen');
    session.change({ view: [600, 960], player: [0, 0, 600, 338], video: [0, 0, 600, 338], chat: [0, 338, 600, 622] });
    assert.equal(session.kind(), 'fullscreen');
    assert.deepEqual(session.told, []);
});

test('held upright, the volume with its slider beside it is in the row: the recommendations are between the time and the way out', () => {
    const size = (width, height) => ({ view: [width, 823], player: [0, 0, width, height], video: [0, 0, width, height], chat: [0, height, width, 823 - height] });
    const session = open({ hasList: true, before: (page) => page.setClass('ytp-delhi-horizontal-volume-controls', true) });
    session.buttons.state.left = ['play', 'mute', 'time']; // the page folds the others away
    session.go(size(411, 231));
    const narrow = () => session.player.getAttribute('data-ynv-places-narrow');
    // From where the page has it, in the middle of the player.
    const grid = (width) => width / 2 - 24 + Number.parseFloat(session.gridButtons.style.getPropertyValue('--ynv-grid-x'));
    assert.deepEqual([session.kind(), narrow(), session.grid()], ['low', 'beside', 'upright']);
    const [time, exit] = ['time-wrapper', 'fullscreen-button'].map(session.read);
    assert.equal(time.left + time.width, 252, 'a long time, after the open slider');
    assert.deepEqual([grid(411), exit.left], [295, 351]);
    // With the playlist in the row it is right before that, and back when that is above the row again.
    session.change(size(411, 200));
    assert.deepEqual([session.panelsOf(), grid(411)], ['chat playlist row', 247]);
    session.setPlaylist(false);
    session.wait();
    assert.deepEqual([session.panelsOf(), grid(411)], ['chat', 295], 'the playlist goes, and no box has another size');
    session.setPlaylist(true);
    session.wait();
    assert.deepEqual([session.panelsOf(), grid(411)], ['chat playlist row', 247]);
    session.change(size(411, 231));
    assert.deepEqual([session.panelsOf(), grid(411)], ['chat playlist', 295]);
    session.setClass('ytp-delhi-horizontal-volume-controls', false);
    session.change();
    assert.deepEqual([session.kind(), narrow()], ['low', null], 'the other kind of volume in a player of the same size');
    session.setClass('ytp-delhi-horizontal-volume-controls', true);
    session.change();
    assert.deepEqual([narrow(), grid(411)], ['beside', 295]);
    // Two are at the upper right, not three: it fits where the other arrangement does not.
    session.change(size(320, 218));
    assert.deepEqual([session.kind(), grid(320)], ['low', 204]);
    session.change(size(311, 218));
    assert.equal(session.kind(), null, 'too narrow for a long time');
    session.setClass('ytp-delhi-horizontal-volume-controls', false);
    session.change(size(320, 218));
    assert.equal(session.kind(), null, 'three at the upper right');
    session.leave();
    session.wait();
    assert.deepEqual([session.kind(), narrow(), session.grid(), session.told], ['page', null, null, []]);
});

test('on its side the volume beside the time only gives way, and nothing has another place', () => {
    const session = open();
    session.go(BESIDE);
    const before = session.gridButtons.style.getPropertyValue('--ynv-grid-x');
    const other = open({ before: (page) => page.setClass('ytp-delhi-horizontal-volume-controls', true) });
    other.go(BESIDE);
    assert.deepEqual([other.kind(), other.player.getAttribute('data-ynv-places-narrow')], ['fullscreen', 'beside']);
    assert.equal(other.gridButtons.style.getPropertyValue('--ynv-grid-x'), before);
});

test('rules: the time ends where the button for the recommendations begins, in players of every width', () => {
    const { findGridPlace } = require('../src/player-room.js');
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replaceAll('\r\n', '\n');
    const ends = [...css.matchAll(/\[data-ynv-control-places="low"\][^{}]*~="beside"\]([^{}]*) > \.ytp-left-controls \{\s*margin-right: ([^;]+) !important;/g)];
    assert.deepEqual(ends.map(([, , value]) => value), ['max(56px, calc((var(--ynv-places-width) - 279px) / 2))', '104px']);
    assert.match(ends[1][1], /panel-buttons~="row"/);
    for (let width = 288; width <= 520; width += 1) {
        const room = { left: 12, right: 12 + width, bottom: 219, width, height: 219 };
        const exit = room.right - 48;
        const { left, bottom } = findGridPlace(room, 'low', 48, null, { isVolumeBeside: true, isListInRow: false });
        assert.equal(exit - left, Math.max(56, (width - 279) / 2), `${width}`);
        assert.equal(bottom, 170);
        // Without its slider the volume always leaves enough for the longest time, and its button.
        assert.ok(left - room.left >= 48 + 8 + 128, `${width}: a long time`);
        assert.ok(exit - left >= 56, `${width}: 8 to the way out`);
        // In the middle of what is left beside the open slider, where that has room.
        if (width >= 391) assert.ok(Math.abs((room.left + 279 + exit) / 2 - (left + 24)) < 0.01, `${width}`);
        assert.equal(exit - findGridPlace(room, 'low', 48, null, { isVolumeBeside: true, isListInRow: true }).left, 104);
        assert.deepEqual(findGridPlace(room, 'fullscreen', 48, null, { isVolumeBeside: true }), findGridPlace(room, 'fullscreen'));
    }
});

test('rules: the slider of the volume is there as a whole or not at all, and its button always', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/touch-controls.css'), 'utf8').replaceAll('\r\n', '\n');
    const ruleOf = (end) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes(':root:fullscreen') && selector.trim().endsWith(end)).map(([, , lines]) => lines);
    const [area] = ruleOf('> .ytp-volume-area');
    for (const line of ['flex: 0 1 auto', 'flex-wrap: wrap', 'min-width: 48px', 'padding: 0', 'overflow: clip']) assert.match(area, new RegExp(`${line} !important;`), line);
    assert.match(ruleOf('~ .ytp-time-display')[0], /flex: none !important;/, 'the time does not give way');
    assert.doesNotMatch(area, /display: none|visibility|pointer-events/);
});

test('rules: as low as the button to play allows, where the volume has no slider under it', () => {
    const snapshot = (width, height, isVolumeBeside) => ({
        clientViewport: { width: width + 24, height: 823 }, fullscreen: { state: 'DOCUMENT' }, identity: {}, theatre: {},
        elements: { player: { status: 'MEASURED', ...box(0, 0, width + 24, height + 60) }, controlBar: { status: 'MEASURED', ...box(12, height - 72, width, 72) }, chatRoot: {}, video: {} },
        touchControls: { status: 'MEASURED', isTouch: true, isKnown: true, isFolded: true, isSized: true, isVolumeBeside }
    });
    const block = (...values) => places.findBlock(snapshot(...values));
    assert.deepEqual([block(336, 157, true), block(336, 156, true), block(336, 165, false), block(336, 164, false)], [null, 'player-too-small', null, 'player-too-small']);
    assert.deepEqual([block(387, 165, true), block(387, 164, true)], [null, 'player-too-small']);
    const larger = snapshot(400, 290, true);
    assert.equal(places.findBlock({ ...larger, touchControls: { ...larger.touchControls, isFolded: false } }), 'player-too-small', 'the other arrangements need what they did');
    assert.deepEqual([block(288, 218, true), block(287, 218, true), block(335, 218, false)], [null, 'player-too-small', 'player-too-small']);
});

test('the matrix: chat and playlist to the right, and none of the main buttons moves for them', () => {
    let first = null;
    for (const [name, hasList, toggles, expected] of [
        ['A: alone, without a chat', false, 1, null], ['B: alone, with a chat', false, 2, 'chat'],
        ['C: a playlist, without a chat', true, 1, 'playlist'], ['D: a playlist, with a chat', true, 2, 'chat playlist']
    ]) {
        const session = open({ hasList, before: (page) => { page.setToggles(toggles); if (toggles === 1) page.chat.detach(); } });
        session.go(ALONE);
        assert.deepEqual([session.kind(), session.panelsOf()], ['fullscreen', expected], name);
        first ??= session.main();
        assert.deepEqual(session.main(), first, name);
        if (hasList) assert.deepEqual([session.read('playlist-menu-button').left, session.read('playlist-menu-button').top].map(Math.round), [863, 359], name);
    }
});

test('a playlist that is open or closed, a chat that is opened and closed: both buttons stay where they are', () => {
    const session = open({ hasList: true });
    session.go(BESIDE);
    assert.equal(session.panelsOf(), 'chat playlist');
    for (let count = 0; count < 3; count += 1) {
        session.change(ALONE);
        assert.equal(session.panelsOf(), 'chat playlist');
        assert.equal(Math.round(session.read('playlist-menu-button').left), 863);
        session.change(BESIDE);
        assert.equal(session.panelsOf(), 'chat playlist');
        assert.equal(Math.round(session.read('playlist-menu-button').left), 540);
    }
    session.setPlaylist(false);
    session.wait();
    assert.deepEqual([session.panelsOf(), session.value('--ynv-playlist-x')], ['chat', '']);
    session.setPlaylist(true);
    session.wait();
    assert.equal(session.panelsOf(), 'chat playlist');
});

test('the bar of the page is one step late: closing and opening the chat, other videos and turns', () => {
    const session = open({ hasList: true });
    session.go(BESIDE);
    const { state } = session.buttons;
    let alone = null;
    for (let count = 0; count < 3; count += 1) {
        state.barWidth = 576;
        session.change(ALONE);
        const { left, width } = session.read('fullscreen-button');
        assert.ok(Math.abs(left + width - 911.4) < 1, 'at the end of the player');
        alone ??= session.main();
        assert.deepEqual([session.main(), session.kind(), session.grid()], [alone, 'fullscreen', 'raised']);
        state.barWidth = null;
        session.change(BESIDE);
        assert.equal(Math.round(session.read('fullscreen-button').left), 540);
    }
    for (const id of ['B', 'C', 'D']) {
        session.visit(id);
        assert.deepEqual([session.kind(), session.panelsOf()], ['fullscreen', 'chat playlist'], id);
    }
    session.change({ ...BESIDE, view: [411.4, 923.4], player: [0, 0, 411.4, 231.4], chat: [0, 231.4, 411.4, 400] });
    assert.equal(session.kind(), 'low', 'upright in fullscreen, where the page folds some away');
    session.change(BESIDE);
    assert.equal(session.kind(), 'fullscreen');
    assert.ok(Object.values(session.runtime.getStatus().features).every(({ state: is, failedVideos }) => is === 'CONNECTED' && failedVideos === 0));
});

test('where there is no room for it, the larger buttons and the way out remain', () => {
    const session = open();
    session.go({ ...BESIDE, view: [923.4, 340], player: [0, 0, 600, 297], chat: [600, 0, 323.4, 297] });
    assert.equal(session.blockOf('controlPlaces'), 'player-too-small');
    assertFallback(session, 'too low');
    session.change(BESIDE);
    assert.equal(session.kind(), 'fullscreen');
    session.setClass('ytp-xsmall-width-mode', true);
    session.change();
    assert.deepEqual([session.blockOf('controlPlaces'), session.kind()], ['folded', null]);
    assert.deepEqual(['subtitles', 'settings', 'exit'].every(session.buttons.isReachable), true);
});

test('without effect it is taken back and given up, and the button for the recommendations is placed anew', () => {
    const session = open({ before: (page) => { page.input.arePlacesEffective = false; } });
    assert.deepEqual([session.kind(), session.marks().includes('touch-controls')], [null, true]);
    session.go(BESIDE);
    assertFallback(session, 'beside the chat');
    const { left, top, height } = session.read('fullscreen-grid-buttons-container');
    assert.deepEqual([Math.round(left), Math.round(session.buttons.read(session.buttons.bar).top - top - height)], [12, 37], 'where it is without the arrangement');
    session.buttons.state.barWidth = 576;
    session.change(ALONE);
    assertFallback(session, 'and with a bar that stays short');
    const { writes } = session.player;
    session.change();
    assert.equal(session.player.writes, writes, 'not tried forever');
});

test('without the size for a finger it is not taken for arranged, and not tried forever', () => {
    const session = open({ edit: { 'src/touch-controls-policy.js': (code) => code.replace("[mark('touch-controls')]", "[mark('other')]") } });
    session.go(BESIDE);
    for (let count = 0; count < 3; count += 1) session.change();
    assert.deepEqual([session.kind(), session.runtime.getCurrent().snapshot.touchControls.isSized, session.buttons.hasOverlap()], [null, false, false]);
    const { writes } = session.player;
    session.change();
    assert.equal(session.player.writes, writes);
});

test('applied and taken back, the button for the recommendations follows each time', () => {
    const session = open();
    session.go(BESIDE);
    const yOf = () => Math.round(Number.parseFloat(session.gridButtons.style.getPropertyValue('--ynv-grid-y')));
    const placed = yOf();
    assert.equal(Math.round(session.read('fullscreen-grid-buttons-container').left + 24), 300, 'in the middle of the row');
    session.setClass('ytp-xsmall-width-mode', true);
    session.change();
    assert.notEqual(yOf(), placed);
    assert.equal(Math.round(session.read('fullscreen-grid-buttons-container').left), 12);
    session.setClass('ytp-xsmall-width-mode', false);
    session.change();
    assert.deepEqual([yOf(), Math.round(session.read('fullscreen-grid-buttons-container').left + 24)], [placed, 300]);
});

test('without a part of it: the rest goes on', () => {
    for (const [file, kind, panelMark] of [
        ['src/control-places-policy.js', null, null], ['src/touch-controls-policy.js', null, null], ['src/fullscreen-grid-policy.js', 'fullscreen', 'chat'],
        ['src/fullscreen-controls-policy.js', 'fullscreen', 'chat'], ['src/fullscreen-chat-policy.js', 'fullscreen', 'chat']
    ]) {
        const session = open({ missing: [file] });
        session.go(BESIDE);
        assert.deepEqual([session.kind(), session.panelsOf()], [kind, panelMark], file);
        if (!kind) assert.deepEqual([session.buttons.hasOverlap(), ['subtitles', 'settings', 'exit'].every(session.buttons.isReachable)], [false, true], file);
    }
});

test('the buttons under it are replaced or gone, or lie on each other: nothing that does not work stays', () => {
    const session = open();
    session.go(BESIDE);
    const button = session.player.querySelector('.ytp-fullscreen-button');
    button.classes = ['ytp-button'];
    session.change();
    assert.deepEqual([session.kind(), session.blockOf('controlPlaces')], [null, 'capability:touchControls:MISSING']);
    assert.equal(session.row(), 'active', 'the row is still corrected');
    button.classes = ['ytp-button', 'ytp-fullscreen-button'];
    session.change();
    assert.equal(session.kind(), 'fullscreen');
    session.input.shift = 230; // the upper ones come down on the row
    session.change({ ...BESIDE, player: [0, 0, 590, 411.4] });
    assertFallback(session, 'overlapping');
});

test('during an advertisement it is kept, and what the page shows is not judged', () => {
    const session = open();
    session.go(BESIDE);
    session.setClass('ad-showing', true);
    session.input.arePlacesEffective = false;
    session.change();
    session.change();
    assert.equal(session.kind(), 'fullscreen');
    session.setClass('ad-showing', false);
    session.input.arePlacesEffective = true;
    session.change();
    assert.equal(session.kind(), 'fullscreen');
    assert.equal(session.runtime.getStatus().features.controlPlaces.failedVideos, 0);
});

test('the button of the chat is told by its state, and in doubt all stay together', () => {
    for (const [toggles, pressed, expected] of [[2, 'false', null], [2, 'true', 'chat'], [1, 'mixed', null], [0, null, null]]) {
        const session = open({ before: (page) => page.setToggles(toggles, pressed) });
        session.go(BESIDE);
        assert.deepEqual([session.panelsOf(), session.kind()], [expected, 'fullscreen'], `${toggles} ${pressed}`);
    }
});

test('the button of the playlist: from wherever the page has it, in a few steps, or not at all', () => {
    const session = open({ hasList: true });
    session.ownList.step = 0.9; // the page adds to it by itself
    session.go(ALONE);
    const { left } = session.read('playlist-menu-button');
    assert.ok(Math.abs(left - 863.4) <= 2, String(left));
    session.ownList.place = [100, 300];
    session.change({ ...ALONE, player: [0, 0, 900, 411.4] });
    assert.ok(Math.abs(session.read('playlist-menu-button').left - 840) <= 2);
    const { writes } = session.player;
    session.change();
    assert.equal(session.player.writes, writes);

    const other = open({ hasList: true });
    other.ownList.isEffective = false;
    other.go(ALONE);
    other.change();
    assert.deepEqual([other.panelsOf(), other.kind()], [null, 'fullscreen'], 'the page has its own way');
});

// --- the rules ---

const box = (left, top, width, height) => ({ rect: { left, top, width, height } });
const part = (name, left, top, width = 48, height = 48) => ({ name, left, top, width, height });
const PARTS = [part('play', 270, 170, 60, 60), part('settings', 540, 8), part('fullscreen', 540, 253.4), part(null, 12, 253.4, 121)];
const snapshotOf = ({ player = box(0, 0, 600, 411.4), bar = box(12, 339.4, 576, 72), view = [923.4, 411.4], fullscreen = 'DOCUMENT', ...touchControls } = {}) => ({
    identity: { rootKey: 1 }, clientViewport: { width: view[0], height: view[1] }, fullscreen: { state: fullscreen },
    elements: { player, controlBar: bar, nativeChat: { status: 'MEASURED', rect: { left: 600, width: 300 } } }, stage: { chatVisible: { value: true } },
    touchControls: {
        isTouch: true, isKnown: true, isSized: true, isFolded: false, isSetAside: false, places: 'fullscreen', seekBar: { left: 12, top: 334, width: 576, height: 5 }, parts: PARTS, ...touchControls
    }
});

test('rules: where it stays away, and at which size it begins', () => {
    const { findBlock, plan } = places;
    assert.equal(findBlock(snapshotOf()), null);
    for (const [change, reason] of [
        [{ isTouch: false }, 'no-touch-input'], [{ isKnown: false }, 'unknown-look'], [{ isFolded: true }, 'folded'],
        [{ player: box(400, 0, 600, 411.4) }, 'player-outside-viewport'], [{ player: box(20, 0, 600, 411.4) }, 'bar-not-in-player'],
        [{ bar: box(12, 339.4, 576, 0) }, 'bar-not-in-player'], [{ player: box(0, 113.4, 600, 298), bar: box(12, 339, 576, 72) }, 'player-too-small'],
        [{ player: box(0, 0, 299, 411.4) }, 'player-too-small']
    ]) assert.equal(findBlock(snapshotOf(change)), reason);
    assert.equal(findBlock(snapshotOf({ player: box(0, 113.4, 600, 298) })), null);
    assert.equal(findBlock(snapshotOf({ player: box(0, 0, 300, 411.4) })), null, '600 wide, half of it a panel');
    const page = (width, height) => snapshotOf({ fullscreen: 'NONE', isFolded: true, view: [411, 740], player: box(0, 0, width, height), bar: box(12, height - 72, width - 24, 72) });
    assert.deepEqual([findBlock(page(360, 165)), findBlock(page(359, 165)), findBlock(page(360, 164))], [null, 'player-too-small', 'player-too-small']);
    const values = plan(snapshotOf());
    assert.deepEqual(values, { kind: 'fullscreen', width: 576, height: 411.4, narrow: '' });
    assert.equal(plan(snapshotOf({ player: box(0, 0, 600.4, 411.4) }), values), values, 'half a pixel');
    assert.deepEqual(plan(snapshotOf({ bar: box(12, 339.4, 900, 72) }), values), values, 'however wide the bar of the page is');
    // The page has moved its panel and has not measured since: its bar is short, the player is not.
    assert.equal(plan(page(411, 231)).width, 387);
    const stale = page(411, 231);
    stale.elements.controlBar = box(12, 159, 100, 72);
    assert.deepEqual([findBlock(stale), plan(stale).width], [null, 387]);
    assert.equal(plan(snapshotOf({ fullscreen: 'NONE' }), values).kind, 'page');
});

test('rules: what is no arrangement', () => {
    const { findFailure } = places;
    const failureOf = (...changed) => findFailure(snapshotOf({ parts: [...PARTS.filter(({ name }) => !changed.some((other) => other.name === name)), ...changed] }));
    assert.equal(findFailure(snapshotOf()), null);
    assert.equal(findFailure(snapshotOf({ parts: undefined })), 'unreadable');
    assert.equal(findFailure(snapshotOf({ seekBar: null })), 'unreadable');
    assert.equal(findFailure(snapshotOf({ parts: undefined, isSetAside: true })), null);
    assert.equal(findFailure(snapshotOf({ isSized: false, isSetAside: true })), 'controls-not-sized');
    assert.notEqual(places.describeCondition(snapshotOf({ isSized: false })), places.describeCondition(snapshotOf()));
    assert.equal(failureOf(part('play', 60, 170, 60, 60)), 'not-effective');
    assert.equal(failureOf(part('settings', 540, 30)), 'not-effective');
    assert.equal(failureOf(part('fullscreen', 360, 253.4)), 'not-effective');
    assert.equal(failureOf(part('other', 560, 100)), 'outside-player');
    assert.equal(failureOf(part('other', 200, 265)), 'over-seek-bar');
    assert.equal(failureOf(part('other', 200, 339)), 'over-seek-bar');
    assert.equal(failureOf(part('other', 200, 262 + 1)), null, 'just above it');
    assert.equal(failureOf(part('other', 200, 350)), null, 'just below it');
    assert.equal(failureOf(part('other', 300, 200)), 'overlap');
    assert.equal(findFailure(snapshotOf({ parts: PARTS.filter(({ name }) => name !== 'settings') })), null, 'a missing one is no failure');
});

test('rules: the chat and the playlist', () => {
    const { findBlock, findStartBlock, plan, toOperations } = panels;
    const at = (panelToggles, playlistButton, more) => { const snapshot = snapshotOf(more); return { ...snapshot, panelToggles, elements: { ...snapshot.elements, playlistButton } }; };
    const chat = { count: 2, pressed: 'true' };
    assert.equal(findBlock(at(chat, null, { places: null })), 'controls-not-placed');
    assert.equal(findBlock(at(chat, null, { places: null, isTouch: false })), 'no-touch-input');
    assert.equal(findBlock(at(chat, null, { isSized: false })), 'controls-not-placed');
    assert.equal(findStartBlock(at(chat)), null);
    assert.equal(findStartBlock(at({ count: 2, pressed: null })), 'no-panel-button');
    assert.equal(findStartBlock({ ...at(chat), elements: { ...at(chat).elements, nativeChat: { status: 'MISSING' } } }), 'no-panel-button');
    const first = plan(at(chat, box(500, 20, 48, 48)));
    assert.deepEqual(first, { hasChat: true, count: 2, playlist: { x: 40, y: 339.4, steps: 1, place: { left: 540, top: 359.4 }, isInRow: false } });
    assert.equal(plan(at(chat, box(540, 359.4, 48, 48)), first), first);
    // Its button is pressed a moment before the chat is there, which changes nothing.
    assert.equal(plan(at({ count: 2, pressed: 'false' }, box(540, 359.4, 48, 48)), first), first);
    assert.equal(plan(at({ count: 3, pressed: 'false' }, box(540, 359.4, 48, 48)), first).hasChat, false, 'another button may be the last one');
    let values = first;
    for (let step = 0; step < 6; step += 1) values = plan(at(chat, box(100, 20, 48, 48)), values);
    assert.equal(values.playlist.steps, 3, 'it does not run after the button forever');
    assert.equal(plan(at({ count: 0, pressed: null })), null);
    assert.deepEqual(toOperations(first).map(({ name, value }) => [name, value]), [['--ynv-playlist-x', '40px'], ['--ynv-playlist-y', '339.4px'], ['data-ynv-panel-buttons', 'chat playlist']]);
    // Beside the buttons for the video from 324 on, below that in the row above the seek bar.
    const narrow = (width) => plan(at(chat, box(100, 20, 48, 48), { player: box(0, 0, width, 360), bar: box(12, 288, width - 24, 72) }));
    assert.deepEqual([narrow(324).playlist.isInRow, narrow(324).playlist.place], [false, { left: 264, top: 308 }]);
    assert.deepEqual([narrow(323).playlist.isInRow, narrow(300).playlist.place], [true, { left: 184, top: 202 }]);
    assert.deepEqual([narrow(323), narrow(324)].map((value) => toOperations(value).at(-1).value), ['chat playlist row', 'chat playlist']);
    assert.equal(findBlock(at(chat, null, { player: box(0, 0, 299, 360), bar: box(12, 288, 275, 72) })), 'player-too-small');
});

test('rules: in a low player the playlist is above the button for fullscreen, or beside it where the settings are too close', () => {
    const { plan, toOperations } = panels;
    const low = (height, row = null) => plan({
        clientViewport: { width: 411, height: 823 }, touchControls: { places: 'low', isSized: true, isTouch: true }, panelToggles: { count: 0, pressed: null },
        elements: { player: box(0, 0, 411, 231), controlBar: box(12, height - 72, 387, 72), rightControls: row, playlistButton: box(300, 20, 48, 48), nativeChat: { status: 'MISSING' } }
    }).playlist;
    assert.deepEqual([low(201).isInRow, low(201).place], [false, { left: 351, top: 56 }], '8 below the settings, which end at 48');
    assert.deepEqual([low(200).isInRow, low(200).place], [true, { left: 295, top: 103 }]);
    // As high as the buttons there really are, as the one for the recommendations.
    assert.deepEqual(low(185, box(339, 91, 60, 48)).place, { left: 295, top: 91 });
    assert.deepEqual(low(185, box(339, 150, 60, 48)).place, { left: 295, top: 88 }, 'that is not yet the row');
    assert.equal(toOperations({ hasChat: false, playlist: low(200) }).at(-1).value, 'playlist row');
});

test('the style sheet: only under a finger, only with both marks, and never what the page seeks by', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.deepEqual([...css.matchAll(/@media ([^{]+)\{/g)].map(([, query]) => query.trim()), ['(pointer: coarse)']);
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*:[^{}]*)\}/g)].map(([, selector, body]) => [selector.replace(/@media[^{]*\{/, '').trim(), body]);
    assert.ok(rules.length > 25);
    for (const [selector, body] of rules) {
        assert.match(selector, /#movie_player\[data-ynv-touch-controls\]/, selector);
        assert.match(selector, /\[data-ynv-control-places="(page|fullscreen|low)"\]/, selector);
        for (const aside of ['.ad-showing', '.ad-interrupting', '.ended-mode', '.ytp-player-minimized', '.ytp-fullscreen-grid-active']) assert.ok(selector.includes(`:not(${aside})`), selector);
        if (/progress-bar|chrome-bottom$/.test(selector) && !/ytp-heat-map-container/.test(selector) && !/\.ytp-tooltip\.ytp-preview/.test(selector)) assert.doesNotMatch(body.replaceAll(/var\([^)]*\)/g, ''), /width|left|right|margin|padding|transform|scale/, selector);
        // Hidden are the controls alone, and only by what the page itself says of its strip.
        if (/visibility: hidden|opacity: 0/.test(body) && /fine-scrubbing-enable|ytp-drag/.test(selector)) assert.match(selector, / (?:\.ytp-chrome-controls|:is\([^()]*\.ytp-playlist-menu-button\))$/);
        else if (!selector.endsWith('.ytp-bezel') && !selector.includes('.ytp-cued-thumbnail-overlay') && !selector.endsWith('.ytp-storyboard-framepreview-img')) assert.doesNotMatch(body, /display: none|visibility: hidden|opacity/, selector);
    }
    assert.equal(TURNED.view[0] > TURNED.view[1], true);
});

test('the style sheet: where the playlist is in the row, the box of the controls lets a finger through, and the seek bar does not', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const told = [...css.matchAll(/([^{}]+)\{([^{}]*pointer-events[^{}]*)\}/g)].filter(([, selector]) => selector.includes('[data-ynv-panel-buttons~="row"]'))
        .map(([, selector, body]) => [/places="(\w+)"/.exec(selector)[1], selector.trim().split(' ').at(-1), body.trim()]);
    assert.deepEqual(told.filter(([place]) => place === 'low'), [
        ['low', '.ytp-chrome-bottom', 'pointer-events: none;'], ['low', '.ytp-progress-bar-container', 'pointer-events: auto;']
    ]);
});

test('the style sheet: the box that the controls stand in keeps the height of the page, in each of its three sizes', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const held = [...css.matchAll(/([^{}]+)\{([^{}]*min-height[^{}]*)\}/g)].filter(([, selector]) => selector.trim().endsWith('.ytp-chrome-bottom')).map(([, selector, body]) => [
        /\)\.ytp-xsmall-width-mode:not/.test(selector) ? 'small' : selector.includes('.ytp-big-mode:not(.ytp-xsmall-width-mode)') ? 'big' : 'plain', body.trim()]);
    assert.deepEqual(held, [
        ['plain', 'min-height: var(--yt-delhi-bottom-controls-height, 72px) !important;'],
        ['small', 'min-height: var(--yt-delhi-bottom-controls-height-xsmall-width-mode, 64px) !important;'],
        ['big', 'min-height: var(--yt-delhi-big-mode-bottom-controls-height, 96px) !important;']
    ]);
    const [, kept] = /\.ytp-fine-scrubbing-enable[^{}]* \.ytp-chrome-controls \{([^}]*)\}/.exec(css);
    assert.deepEqual(kept.split(';').map((line) => line.trim()).filter(Boolean), ['display: flex !important', 'visibility: hidden !important']);
});

test('the style sheet: bar and strip stand on each other, whatever way the page draws the strip out', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const linesOf = (end) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.trim().endsWith(end)).map(([, , body]) => body.split(';').map((line) => line.trim()).filter(Boolean));
    assert.ok(linesOf('.ytp-chrome-bottom > .ytp-progress-bar-container').some((lines) => lines.join() === 'display: flex !important,flex-direction: column,justify-content: flex-end'));
    // Neither goes where the page has written it to: the one up, the other down below the screen.
    assert.deepEqual(linesOf('> :is(.ytp-heat-map-container, .ytp-progress-bar, .ytp-fine-scrubbing-container)'), [['position: relative !important', 'bottom: auto !important', 'flex: none', 'transform: none !important']]);
    assert.doesNotMatch(css, /translate: 0 calc\(-1 \* var\(--yt-delhi/, 'the preview has a place of its own');
});

test('the style sheet: a strip that is drawn up is seen whole, by its own height alone, and is left to the page once it is open', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replaceAll('\r\n', '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const [, inside] = /@supports \(scale: tan\(atan2\(1cqh, 1px\)\)\) \{\n([\s\S]*?)\n {4}\}/.exec(css);
    const rules = [...inside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
    assert.equal(rules.length, 3);
    for (const [selector] of rules) assert.match(selector, /:not\(\.ytp-fine-scrubbing-enable\).* \.ytp-fine-scrubbing(?:-container)?$/);
    // The page's own heights of a picture, in its two sizes.
    assert.deepEqual(rules.map(([, body]) => /--ynv-strip: (\d+)px/.exec(body)?.[1]), ['90', '135', undefined]);
    assert.ok(rules[1][0].includes('.ytp-big-mode'));
    assert.match(rules[2][1], /height: var\(--ynv-strip\);[\s\S]*scale: min\(1, tan\(atan2\(100cqh, var\(--ynv-strip\)\)\)\);/);
    // It asks for nothing that is judged anew with every message over the picture.
    assert.equal((css.match(/:has\(/g) ?? []).length, 2, 'those of the large button only');
    // The class on the bar stays after the strip: nothing is hidden for it alone.
    const hidden = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map((rule) => rule.split('{')).filter(([selector]) => selector.includes('.ytp-drag'))
        .flatMap(([selectors]) => selectors.split(/,(?![^(]*\))/)).filter((selector) => selector.includes('.ytp-drag'));
    assert.equal(hidden.length, 1);
    assert.match(hidden[0], /\)\.ytp-progress-bar-hover:not\(\.ad-showing\)/);
    // A tap is over before the buttons go.
    const [, gone] = /\.ytp-progress-bar-container\.ytp-drag ~ \.ytp-chrome-controls,[^{}]*\.ytp-progress-bar-hover:not[^{}]*\{([^}]*)\}/.exec(css);
    assert.deepEqual(gone.split(';').map((line) => line.trim()).filter(Boolean), ['opacity: 0 !important', 'transition: opacity .1s linear .2s !important']);
});

// The rules for the page's previews of a place in the video, as the page's own names have them.
const readPreviews = () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replaceAll('\r\n', '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const lines = (body) => body.split(';').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const rulesOf = (text) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), lines: lines(body) }));
    const inside = [...css.matchAll(/@supports \(scale: tan\(atan2\(1cqh, 1px\)\)\) \{\n([\s\S]*?)\n {4}\}/g)].map(([, text]) => rulesOf(text));
    const all = rulesOf(css.replaceAll(/@supports[^{]*\{/g, '')).filter(({ selector }) => /framepreview|ytp-preview/.test(selector));
    return { all, inside, endingWith: (end) => all.filter(({ selector }) => selector.endsWith(end)) };
};
const TOOLTIP = '> .ytp-tooltip.ytp-preview:not(.ytp-text-detail)';

test('the style sheet: the large preview is in the player as it is, in its own shape, and never larger than the page has it', () => {
    const { inside, endingWith } = readPreviews();
    assert.deepEqual(endingWith('> .ytp-storyboard-framepreview')[0].lines, ['right: 0', 'bottom: 0']);
    assert.deepEqual(endingWith('-img').map(({ lines }) => lines), [
        ['position: absolute', 'top: 50%', 'left: 50%', 'margin: 0 !important', 'translate: -50% -50%', 'container-type: size', 'visibility: hidden']]);
    // One number for both directions, so nothing is drawn out of its shape. 24: both margins.
    assert.deepEqual(endingWith('-img::before').map(({ lines }) => lines), [['content: ""', 'position: absolute', 'inset: 0', 'background: inherit', 'visibility: visible',
        'scale: min(1, tan(atan2(var(--ynv-places-width) + 24px, 100cqw)), tan(atan2(var(--ynv-places-height), 100cqh)))']]);
    // Hidden is the one of the page only where the copy can be drawn.
    assert.ok(inside[1].some(({ selector }) => selector.endsWith('-img')));
    // The page shows and hides it by itself, and it goes nowhere out of the player.
    for (const { selector, lines } of readPreviews().all.filter(({ selector: name }) => name.includes('framepreview'))) assert.doesNotMatch(lines.join(';'), /display|opacity|fixed|z-index|overflow/, selector);
});

test('the style sheet: the small preview keeps clear of the bar and of the strip, by numbers that belong together', () => {
    const { endingWith, all } = readPreviews();
    const rules = endingWith(TOOLTIP).filter(({ lines }) => !lines.join().startsWith('pointer-events'));
    const value = (index, name) => rules[index].lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2);
    assert.equal(rules.length, 5);
    assert.deepEqual(rules.map(({ selector }) => [selector.startsWith(':root:fullscreen') && /places="(\w+)"/.exec(selector)[1], selector.includes('.ytp-big-mode')]),
        [[false, false], ['fullscreen', false], ['low', false], [false, true], ['fullscreen', true]]);
    // The page's strip is as high as control-places.css has it for its own rule, in both sizes.
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8');
    assert.deepEqual([value(0, '--ynv-preview-strip'), value(3, '--ynv-preview-strip')], [...css.matchAll(/--ynv-strip: (\d+px)/g)].map(([, height]) => height));
    assert.deepEqual([value(0, '--ynv-preview-picture'), value(3, '--ynv-preview-picture')], ['145px', '214px']);
    assert.equal(value(0, '--ynv-preview-below'), 'calc(var(--ynv-preview-bar) + var(--ynv-preview-strip) + 45px)');
    assert.equal(value(0, '--ynv-preview-scale'), 'min(1, tan(atan2(var(--ynv-places-height) + var(--ynv-preview-peek) - var(--ynv-preview-below) - 20px, var(--ynv-preview-picture))))');
    assert.deepEqual(rules[0].lines.slice(-4), ['top: auto !important', 'bottom: var(--ynv-preview-below) !important', 'transform-origin: 50% 100%', 'scale: var(--ynv-preview-scale)']);
    // The upper edge of the bar: 12 and 6 where it is placed here, and by the page's own heights elsewhere.
    assert.deepEqual([value(0, '--ynv-preview-peek'), value(0, '--ynv-preview-bar')], ['0px', 'calc(var(--ynv-preview-peek) + 18px)']);
    assert.deepEqual(rules[1].lines, ['--ynv-preview-peek: var(--ytp-grid-peek-height, 12px)', '--ynv-preview-bar: calc(var(--yt-delhi-bottom-controls-height, 72px) + var(--ynv-preview-peek) + 6px)']);
    assert.deepEqual(rules[2].lines, ['--ynv-preview-peek: var(--ytp-grid-peek-height, 12px)']);
    assert.deepEqual(rules[4].lines, ['--ynv-preview-bar: calc(var(--yt-delhi-big-mode-bottom-controls-height, 96px) + var(--ynv-preview-peek) + 8px)']);
    // From left to right it is where the page has written it.
    for (const { selector, lines } of all.filter(({ selector: name }) => name.endsWith(TOOLTIP))) assert.doesNotMatch(lines.join(';'), /(?:^|;)(?:left|right|width|margin|translate|display|opacity)/, selector);
    // Time and hint are as large as before, whatever the picture is.
    const [time, hint] = ['.ytp-tooltip-progress-bar-pill', '.ytp-tooltip-edu'].map((name) => endingWith(`${TOOLTIP} > ${name}`)[0].lines);
    for (const lines of [time, hint]) assert.ok(lines.includes('scale: calc(1 / var(--ynv-preview-scale))'));
    assert.ok(time.includes('top: calc(100% + 6px / var(--ynv-preview-scale)) !important') && time.includes('position: absolute !important') && time.includes('transform-origin: 50% 0'));
    assert.ok(hint.includes('bottom: 100% !important') && hint.includes('transform-origin: 50% 100%'));
});

test('the style sheet: neither preview takes a touch, but for the page\'s own way back while its strip is open', () => {
    const [rule, ...others] = readPreviews().all.filter(({ lines }) => lines.some((line) => line.startsWith('pointer-events')));
    assert.deepEqual([others.length, rule.lines], [0, ['pointer-events: none !important']]);
    const [small, large] = rule.selector.split(',\n').map((selector) => selector.trim());
    assert.ok(small.endsWith(TOOLTIP) && !small.includes('fine-scrubbing'));
    assert.ok(large.endsWith(' > .ytp-storyboard-framepreview') && large.includes(':not(.ytp-fine-scrubbing-enable)'));
});

test('the style sheet: the button to play gives way only to the one of the page that is seen at its place', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const [rule, ...others] = [...css.matchAll(/([^{}]+)\{([^{}]*:[^{}]*)\}/g)].filter(([, selector]) => selector.includes('cued-thumbnail'));
    assert.equal(others.length, 0);
    const [, selector, body] = rule;
    // Not while a menu is open, where the page hides its own, and not for a keyboard.
    for (const part of [':not(.ytp-menu-shown)', ':not(.ytp-probably-keyboard-focus)', '.ytp-cued-thumbnail-overlay:not([aria-hidden="true"]):not([style*="display: none"], [style*="display:none"])',
        ':has(> .ytp-large-play-button)', ':not(:has(> .ytp-large-play-button:is([style*="display: none"], [style*="display:none"])))']) assert.ok(selector.includes(part), part);
    assert.match(selector.trim(), / > \.ytp-play-button$/);
    // Neither out of reach for a keyboard nor for assistive technology.
    assert.deepEqual(body.split(';').map((line) => line.trim()).filter(Boolean), ['opacity: 0 !important', 'pointer-events: none !important']);
});

test('the style sheet: a pressed button shows one circle, and what the page tells is still told', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/control-places.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*:[^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body.trim()]);
    // The sign in the middle: only while the controls are seen, only the one without a text, and
    // not taken away from assistive technology.
    const signs = rules.filter(([selector]) => selector.includes('ytp-bezel'));
    assert.equal(signs.length, 1);
    assert.match(signs[0][0], /:not\(\.ytp-autohide\) \.ytp-bezel-text-hide > \.ytp-bezel$/);
    assert.equal(signs[0][1], 'opacity: 0 !important;');
    // The light of a pressed button stays; only that of a pointer which is not there goes.
    const lights = rules.filter(([, body]) => body.includes('background-color'));
    assert.equal(lights.length, 1);
    for (const selector of lights[0][0].split(/,\s*(?=#movie_player)/)) assert.match(selector, /:hover:not\(:active\)::(before|after)$/);
    for (const [selector, body] of rules) {
        if (!selector.includes('.ytp-drag')) assert.doesNotMatch(body, /animation|transition|box-shadow|outline/, selector);
        if (/::(before|after)$/.test(selector) && !selector.endsWith('-img::before')) assert.doesNotMatch(body, /pointer-events|content/, selector);
    }
});
