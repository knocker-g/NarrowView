// The buttons of the fullscreen player beside an open chat, in the product as it is
// loaded. The page is synthetic; its numbers come from a real device where it says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { createFullscreenPage, DEVICE } = require('./fixtures/fullscreen-page.js');
const controlsPolicy = require('../src/fullscreen-controls-policy.js');
const gridPolicy = require('../src/fullscreen-grid-policy.js');

const urlOf = (id, list = '') => `https://www.youtube.com/watch?v=${id.repeat(11)}${list}`;
const FULL = ['previous', 'play', 'next', 'mute', 'time'];
// device: chat 402 wide beside a player of 521.4, controls 900 wide.
const CLOSED = { player: [0, 36, 923.4, 411.4], chat: [923.4, 60, 402, 596] };

function open(controls = {}, { start = true, missing } = {}) {
    const page = createFullscreenPage({ connect: false, controls });
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    const told = start ? loadProduct(page.window, { missing }) : [];
    const { buttons } = page;
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const marks = () => [buttons.controlRow.getAttribute('data-ynv-fullscreen-controls'), buttons.gridButtons.getAttribute('data-ynv-fullscreen-grid')];
    return {
        ...page, page: page.page, told, runtime, marks,
        value: (name) => Number.parseFloat(buttons.controlRow.style.getPropertyValue(name)),
        isClean: () => [buttons.controlRow, buttons.gridButtons].every((element) => !/ynv/.test(JSON.stringify(element.attributes))),
        change(overrides) {
            if (overrides) page.arrange(overrides);
            page.window.emit('resize');
            page.wait();
        },
        visit(id, list) {
            page.browser.navigate(urlOf(id, list));
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            page.wait();
        }
    };
}
const reachable = ({ buttons }) => ['subtitles', 'settings', 'exit'].filter(buttons.isReachable);
function enter(...args) {
    const session = open(...args);
    session.enter();
    session.wait();
    return session;
}

test('device: without the correction the last three buttons are cut off, and the one between lies on others', () => {
    const session = enter({ left: FULL }, { start: false });
    const { buttons } = session;
    assert.deepEqual(reachable(session), []);
    const { left, width } = buttons.read(buttons.rightControls);
    assert.ok(Math.abs(left + 4 - 764) <= 1, 'subtitles are at 764 on the device');
    assert.ok(Math.abs(left + width - 521.4 - 390.6) <= 1, 'so much is outside of the player');
    assert.equal(buttons.hasOverlap(), true);
});

test('device: with it all of them can be reached, nothing overlaps, and the seek bar is as it was', () => {
    const session = enter({ left: FULL });
    const { buttons } = session;
    assert.deepEqual(reachable(session), ['subtitles', 'settings', 'exit']);
    assert.equal(buttons.hasOverlap(), false);
    assert.ok(Math.abs(session.value('--ynv-controls-width') - (521.4 - 24)) < 0.1, 'as far from the edge as on the left');
    assert.equal(buttons.read(buttons.seekBar).width, 900, 'its width is what the page turns a touch into a time by');
    assert.deepEqual([buttons.seekBar.writes, buttons.bar.writes], [0, 0]);
    assert.deepEqual(session.told, []);
    const { features } = session.runtime.getStatus();
    assert.deepEqual([features.fullscreenControls.state, features.fullscreenGrid.state], ['CONNECTED', 'CONNECTED']);
});

test('the button between the groups: left in the row where all has room, raised above it otherwise', () => {
    for (const [left, time, chapter, player, grid] of [
        [['play'], 100, 0, 521.4, null], // 68 used, and 112 more would do
        [['play', 'next', 'mute'], 100, 0, 521.4, 'raised'], // the slider and a longer time would reach it
        [FULL, 100, 0, 521.4, 'raised'],
        [['play'], 100, 60, 521.4, 'raised'], // the name of a chapter can have any length
        [FULL, 100, 0, 1000, null]
    ]) {
        const session = open({ left, time, chapter });
        session.enter(player === 521.4 ? {} : { view: [1402, 700], player: [0, 0, player, 700], chat: [player, 0, 402, 700] });
        session.wait();
        assert.equal(session.marks()[1], grid, `${left} ${chapter} ${player}`);
        assert.equal(session.buttons.hasOverlap(), false, left.join());
        assert.equal(session.buttons.isOnSeekBar(), false);
    }
});

test('raised it is at the left end, away from the middle of the picture, and nothing reaches it later', () => {
    const session = enter({ left: FULL });
    const { buttons } = session;
    const { left, top, height } = buttons.read(buttons.gridButton);
    assert.deepEqual([left, Math.round(buttons.read(buttons.bar).top - top - height)], [12, 37]);
    const { revision } = session.runtime.getStatus();
    // The slider and the digits: no box that is observed changes with them.
    for (const time of [171, 220, 60]) {
        buttons.state.time = time;
        session.settle();
        assert.equal(buttons.hasOverlap() && buttons.read(buttons.gridButton).top > buttons.read(buttons.bar).top, false);
        assert.deepEqual(buttons.read(buttons.gridButton), { left, top, width: 48, height });
    }
    assert.equal(session.runtime.getStatus().revision, revision, 'and none of it is measured');
});

test('once raised it does not go to and fro', () => {
    // 68 + 112 would do for the first time; with the slider open it does not.
    const session = enter({ left: ['play'], time: 0 });
    assert.equal(session.marks()[1], null);
    session.buttons.state.left = ['play', 'time'];
    session.buttons.state.time = 60;
    session.change();
    assert.equal(session.marks()[1], 'raised');
    session.buttons.state.time = 10;
    session.change();
    assert.equal(session.marks()[1], 'raised', 'more room than at first, but not clearly');
    assert.equal(session.told.length, 0);
});

test('the way out is never covered on the way there, whichever is corrected first', () => {
    const session = open({ left: FULL });
    const seen = [];
    const { buttons } = session;
    const { setAttribute } = buttons.gridButtons;
    buttons.gridButtons.setAttribute = (...args) => {
        setAttribute(...args);
        const [button, right] = [buttons.gridButton, buttons.rightControls].map(buttons.read);
        seen.push(button.left < right.left + right.width && button.left + button.width > right.left && button.top + button.height > right.top);
    };
    session.enter();
    session.wait();
    assert.deepEqual(seen, [false], 'written once, and right at once');
    assert.equal(session.marks()[1], 'raised');
});

test('what it would cover above the row makes it go back, and it is not tried forever', () => {
    const session = enter({ left: FULL });
    const { buttons } = session;
    const place = buttons.read(buttons.gridButton);
    buttons.state.above = { left: place.left - 6, top: place.top - 10, width: 80, height: 60 };
    session.change({ view: [923.4, 400], player: [0, 25, 521.4, 400] });
    session.change();
    session.change();
    assert.deepEqual([session.marks()[1], session.wait()], [null, 0]);
    assert.equal(reachable(session).length, 3);
});

test('only the gaps go when the left side does not fit, and the buttons keep their size', () => {
    // 4 buttons and a long time: 332 without the gaps, 372 with them, in 345.
    const session = enter({ left: FULL, time: 140 });
    assert.equal(session.marks()[0], 'tight');
    assert.deepEqual(session.buttons.parts().map(({ width }) => width), [48, 48, 48, 48, 140]);
    assert.equal(session.buttons.hasOverlap(), false);
    // Measured without the gaps from now on; it must not swing back and forth.
    const { writes } = session.buttons.controlRow;
    session.change();
    session.change();
    assert.deepEqual([session.marks()[0], session.buttons.controlRow.writes], ['tight', writes]);
});

test('the left side gets all the room up to the right one', () => {
    // 304 of 345 are used with the gaps, so they stay.
    const session = enter({ left: FULL, time: 80 });
    assert.deepEqual([session.marks(), session.buttons.hasOverlap()], [['active', 'raised'], false]);
});

test('without a panel the row stays as the page has it, and the button is moved only where it is in the way', () => {
    for (const [time, grid] of [[300, 'raised'], [20, null]]) {
        const session = open({ left: time === 20 ? ['play', 'time'] : FULL, time });
        session.enter(CLOSED);
        session.wait();
        assert.deepEqual([session.marks(), session.buttons.hasOverlap()], [[null, grid], false]);
    }
});

test('outside of fullscreen the controls are not read at all', () => {
    const session = open({ left: FULL });
    session.wait();
    const { snapshot } = session.runtime.getCurrent();
    assert.deepEqual([snapshot.playerParts, snapshot.elements.controlBar], [undefined, undefined]);
    for (const policy of [controlsPolicy, gridPolicy]) assert.equal(typeof policy.describeSituation(snapshot), 'string');
});

test('a page that finishes its move without a word is found by one of the few later checks', () => {
    // Each by its own check: with the others there, one of them would do for all.
    const [controls, grid, video] = ['fullscreen-controls-policy', 'fullscreen-grid-policy', 'fullscreen-video'].map((name) => `src/${name}.js`);
    for (const [missing, marks] of [[[grid, video], ['active', null]], [[controls, video], [null, 'raised']], [[], ['active', 'raised']]]) {
        const session = enter({ left: FULL }, { missing });
        session.browser.navigate(urlOf('B'));
        session.root.attributes['video-id'] = 'B'.repeat(11);
        session.arrange({ player: [600, 36, 521.4, 411.4] });
        session.window.emit('resize');
        session.settle();
        session.browser.runTimers();
        session.settle();
        assert.equal(session.isClean(), true);
        session.arrange({});
        session.wait();
        assert.deepEqual(session.marks(), marks);
    }
});

test('closing the chat gives the page its own controls back, and opening it corrects them again', () => {
    const session = enter({ left: FULL });
    for (let count = 0; count < 3; count += 1) {
        session.change(CLOSED);
        assert.deepEqual([session.marks()[0], session.buttons.hasOverlap()], [null, false]);
        assert.equal(session.buttons.read(session.buttons.rightControls).left, 760);
        session.change({});
        assert.deepEqual(session.marks(), ['active', 'raised']);
    }
    assert.deepEqual(session.told, []);
});

// The page sizes the bar one step late: as wide as beside the chat after that is closed.
const BESIDE = 497.4;
const isAtEnd = ({ buttons, player }) => {
    const { left, width } = buttons.read(buttons.rightControls);
    return Math.abs(left + width - (player.rect[1] + player.rect[2] - 12)) < 1;
};

test('closing the chat while the page leaves its bar as it was: the buttons go to the end of the player', () => {
    const session = enter({ left: FULL });
    const { state } = session.buttons;
    for (let count = 0; count < 3; count += 1) {
        state.barWidth = BESIDE;
        session.change(CLOSED);
        assert.deepEqual([session.marks()[0], isAtEnd(session), session.buttons.hasOverlap()], ['active', true, false]);
        assert.ok(Math.abs(session.value('--ynv-controls-width') - 899.4) < 0.1);
        state.barWidth = null;
        session.change({});
        assert.deepEqual([session.marks()[0], isAtEnd(session), reachable(session).length], ['active', true, 3]);
    }
    state.barWidth = BESIDE;
    session.change(CLOSED);
    // The page catches up: nothing of it stays.
    state.barWidth = null;
    session.change(CLOSED);
    assert.deepEqual([session.marks()[0], session.buttons.controlRow.style.getPropertyValue('--ynv-controls-width'), isAtEnd(session)], [null, '', true]);
    assert.deepEqual([session.buttons.seekBar.writes, session.buttons.bar.writes, session.told], [0, 0, []]);
});

test('a bar that stays short, through other videos, a turn and back to the page', () => {
    const session = enter({ left: FULL });
    session.buttons.state.barWidth = BESIDE;
    session.change(CLOSED);
    for (const id of ['B', 'C', 'D', 'E']) {
        session.visit(id, '&list=PLsecret');
        assert.deepEqual([isAtEnd(session), session.buttons.hasOverlap()], [true, false], id);
    }
    session.change({ view: [411.4, 923.4], player: [0, 0, 411.4, 231], chat: [0, 231, 411.4, 692] });
    assert.deepEqual([session.controlRow.getAttribute('data-ynv-fullscreen-controls'), session.gridButtons.getAttribute('data-ynv-fullscreen-grid')], [null, 'upright'], 'only the button of the recommendations leaves the time');
    session.change(CLOSED);
    assert.equal(isAtEnd(session), true);
    session.exit();
    session.wait();
    assert.equal(session.isClean(), true);
    const { features } = session.runtime.getStatus();
    assert.deepEqual([features.fullscreenControls.failedVideos, features.fullscreenGrid.failedVideos], [0, 0]);
});

test('the class of the time tells a live video, and the button between the groups gives way to its longer text', () => {
    const session = open({ left: ['play', 'time'], time: 60 });
    session.enter(CLOSED);
    session.wait();
    assert.equal(session.marks()[1], null, 'enough room');
    const { state, timeDisplay } = session.buttons;
    const tell = (name, time) => {
        state.time = time;
        const count = session.browser.changeAttribute(timeDisplay, 'class', name);
        session.wait();
        return count;
    };
    tell('ytp-time-display ytp-live', 300);
    assert.deepEqual([session.marks()[1], session.buttons.hasOverlap()], ['raised', false]);
    tell('ytp-time-display', 60);
    assert.deepEqual([session.marks()[1], session.buttons.hasOverlap()], [null, false], 'an archive after it');
    session.exit();
    session.wait();
    assert.equal(tell('ytp-time-display ytp-live', 300), 0, 'only in fullscreen');
});

test('the end of the time is never cut off: the buttons get less wide, and wide again', () => {
    const NARROW = { player: [0, 36, 440, 411.4], chat: [440, 60, 483.4, 596] };
    const session = enter({ left: FULL, time: 137 });
    const { buttons } = session;
    const isWhole = () => { const time = buttons.read(buttons.timeDisplay), group = buttons.read(buttons.rightControls); return time.left + time.width <= group.left + 1; };
    assert.deepEqual([session.marks()[0], isWhole()], ['tight', true]);
    session.change(NARROW);
    assert.deepEqual([session.marks()[0], isWhole(), buttons.hasOverlap()], ['tight narrow', true, false]);
    const { writes } = buttons.controlRow;
    session.change();
    session.change();
    assert.equal(buttons.controlRow.writes, writes, 'it does not go to and fro');
    // 416 without the time (105), what is around it (8) and the margins of the right group (8), for 7 buttons.
    assert.equal(session.value('--ynv-controls-button'), 42);
    session.change({});
    assert.deepEqual([session.marks()[0], isWhole(), session.value('--ynv-controls-button')], ['tight', true, NaN]);
    // Also where the page has made the bar as it should be.
    session.buttons.state.barWidth = 416;
    session.buttons.state.time = 137;
    session.change(NARROW);
    assert.deepEqual([session.marks()[0], isWhole()], ['tight narrow', true]);
});

test('any other width of a panel is followed', () => {
    const session = enter({ left: ['play', 'mute', 'time'] });
    for (const width of [600.4, 480, 700, 521.4]) {
        session.change({ player: [0, 36, width, 411.4], chat: [width, 60, 923.4 - width, 596] });
        assert.ok(Math.abs(session.value('--ynv-controls-width') - (width - 24)) < 0.1);
        assert.deepEqual([session.buttons.hasOverlap(), reachable(session).length], [false, 3], String(width));
    }
});

test('it needs no chat, and the chat no controls', () => {
    const session = open({ left: FULL });
    session.chat.detach();
    session.enter();
    session.wait();
    assert.deepEqual(reachable(session).length, 3);
    assert.equal(session.isApplied(), false, 'the picture is only corrected beside a chat');
});

test('leaving, turning and coming back', () => {
    const session = enter({ left: FULL });
    session.exit();
    assert.equal(session.isClean(), true, 'at once');
    session.wait();
    assert.equal(session.isClean(), true);
    session.enter();
    session.wait();
    assert.equal(reachable(session).length, 3);
    // Upright in fullscreen the page has another layout, and its row is left alone.
    session.change({ view: [411.4, 923.4], player: [0, 0, 411.4, 231], chat: [0, 231, 411.4, 692] });
    assert.deepEqual([session.controlRow.getAttribute('data-ynv-fullscreen-controls'), session.gridButtons.getAttribute('data-ynv-fullscreen-grid')], [null, 'upright'], 'only the button of the recommendations leaves the time');
    session.change({});
    assert.equal(reachable(session).length, 3);
    session.window.emit('pagehide');
    assert.equal(session.isClean(), true);
});

test('through a playlist it stays corrected, also when the page is late', () => {
    const session = enter({ left: FULL });
    for (const id of ['B', 'C', 'D', 'E', 'F']) {
        session.visit(id, '&list=PLsecret');
        assert.deepEqual([reachable(session).length, session.buttons.hasOverlap()], [3, false], id);
    }
    // The player comes back to its place without a word, after another video has begun.
    session.arrange({ player: [600, 36, 521.4, 411.4] });
    session.visit('G', '&list=PLsecret');
    assert.equal(session.isClean(), true);
    session.arrange({});
    session.visit('H', '&list=PLsecret');
    assert.equal(reachable(session).length, 3);
    const { features } = session.runtime.getStatus();
    assert.deepEqual([features.fullscreenControls.failedVideos, features.fullscreenGrid.failedVideos], [0, 0]);
});

test('when it has no effect it is taken back and given up, and the other goes on', () => {
    const session = open({ left: FULL, isEffective: false });
    session.enter();
    session.wait();
    session.change();
    session.change();
    assert.equal(session.isClean(), true);
    const { writes } = session.buttons.controlRow;
    session.window.emit('resize');
    session.wait();
    assert.equal(session.buttons.controlRow.writes, writes, 'no more trials');
    assert.equal(session.isApplied(), true, 'the picture');
});

test('one of the three without the others: each still does its own', () => {
    const files = { controls: 'src/fullscreen-controls-policy.js', grid: 'src/fullscreen-grid-policy.js', video: 'src/fullscreen-video.js' };
    for (const [absent, file] of Object.entries(files)) {
        const session = enter({ left: FULL }, { missing: [file] });
        assert.equal(session.isApplied(), absent !== 'video', absent);
        assert.equal(reachable(session).length, absent === 'controls' ? 0 : 3, absent);
        if (absent !== 'grid') assert.equal(session.buttons.hasOverlap(), false, absent);
    }
});

test('the page takes its controls away while the recommendations are open, and that is no failure', () => {
    const session = enter({ left: FULL });
    session.player.classes = ['ytp-fullscreen-grid-active'];
    session.change();
    assert.deepEqual(session.marks(), ['active', null], 'the button goes with the list');
    session.player.classes = [];
    session.change();
    assert.deepEqual(session.marks(), ['active', 'raised']);
    session.buttons.state.hasGrid = false;
    session.change();
    assert.deepEqual([session.marks()[1], reachable(session).length], [null, 3]);
    assert.equal(session.runtime.getStatus().features.fullscreenGrid.failedVideos, 0);
});

test('hidden for a while by the page itself: everything stays, and nothing is measured', () => {
    const session = enter({ left: FULL });
    const { state, controlRow, gridButtons } = session.buttons;
    const before = [session.marks(), controlRow.writes, gridButtons.writes, session.runtime.getStatus().revision];
    for (let count = 1; count <= 3; count += 1) {
        for (const isHidden of [true, false]) {
            session.player.classes = isHidden ? ['ytp-autohide'] : [];
            state.hasGrid = !isHidden;
            if (!isHidden) assert.equal(session.buttons.hasOverlap(), false);
            session.wait();
            assert.deepEqual([session.marks(), controlRow.writes, gridButtons.writes, session.runtime.getStatus().revision], before);
        }
    }
});

test('when the player changes while the button is hidden, it is at its place as it comes back', () => {
    const session = enter({ left: FULL });
    session.player.classes = ['ytp-autohide'];
    session.buttons.state.hasGrid = false;
    session.change({ player: [0, 36, 600.4, 411.4], chat: [600.4, 60, 323, 596] });
    assert.equal(session.marks()[1], 'raised');
    session.player.classes = [];
    session.buttons.state.hasGrid = true;
    const { left, top, height } = session.buttons.read(session.buttons.gridButton);
    assert.deepEqual([Math.round(left), Math.round(session.buttons.read(session.buttons.bar).top - top - height)], [12, 37]);
});

test('hidden from the beginning, the button is placed when it first appears', () => {
    const session = open({ left: FULL });
    session.player.classes = ['ytp-autohide'];
    session.buttons.state.hasGrid = false;
    session.enter();
    session.wait();
    assert.deepEqual([session.marks(), reachable(session).length], [['active', null], 3]);
    session.player.classes = [];
    session.buttons.state.hasGrid = true;
    session.wait();
    assert.deepEqual([session.marks()[1], session.buttons.hasOverlap()], ['raised', false]);
});

test('once corrected it comes to rest: no timer, no write, no measurement by itself', () => {
    const session = enter({ left: FULL });
    const { controlRow, gridButtons } = session.buttons;
    const before = [controlRow.writes, gridButtons.writes, session.runtime.getStatus().revision];
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size, session.wait()], [0, 0, 0]);
    assert.deepEqual([controlRow.writes, gridButtons.writes, session.runtime.getStatus().revision], before);
});

// --- the rules ---

const box = (left, top, width, height) => ({ rect: { left, top, width, height } });
function snapshotOf({ view = [923.4, 411.4], player = box(0, 0, 521.4, 411.4), bar = box(12, 353, 900, 58), right = box(760, 363, 152, 48),
    left = [{ left: 16, top: 363, width: 48, height: 48 }], grid = box(236.7, 363, 48, 48), flexible = [], above = [] } = {}) {
    return {
        clientViewport: { width: view[0], height: view[1] }, identity: { rootKey: 1 },
        elements: { player, controlBar: bar, controlRow: bar, leftControls: box(12, 363, 748, 48), rightControls: right, gridButton: grid },
        playerParts: { left, flexible, above, isGridOpen: false }
    };
}

test('rules: where the row of buttons is left alone', () => {
    const { findBlock, findStartBlock, plan } = controlsPolicy;
    assert.equal(findBlock(snapshotOf()), null);
    for (const [change, reason] of [
        [{ view: [411.4, 923.4] }, 'not-landscape'], [{ view: [500, 500] }, 'not-landscape'],
        [{ player: box(-2, 0, 521.4, 411.4) }, 'player-outside-viewport'], [{ player: box(404, 0, 521.4, 411.4) }, 'player-outside-viewport'],
        [{ bar: box(-3, 353, 900, 58) }, 'bar-not-in-player'],
        [{ player: box(0, 0, 223, 411.4) }, 'player-too-narrow'], [{ right: box(500, 363, 450, 48) }, 'player-too-narrow'],
        [{ right: box(760, 363, 0, 48) }, 'unknown-controls']
    ]) assert.equal(findBlock(snapshotOf(change)), reason);
    assert.equal(findBlock(snapshotOf({ player: box(0, 0, 224, 411.4) })), null, 'the right group and one button');
    assert.equal(findStartBlock(snapshotOf()), null);
    const fits = snapshotOf({ player: box(0, 0, 923.4, 411.4) });
    assert.deepEqual([findStartBlock(fits), plan(fits)], ['controls-fit', null]);
    assert.equal(controlsPolicy.findFailure(snapshotOf(), null), 'not-effective');
    assert.equal(controlsPolicy.findFailure(snapshotOf({ right: box(357, 363, 152, 48) }), null), null);
    assert.equal(controlsPolicy.findFailure(snapshotOf({ right: box(5, 363, 152, 48) }), null), 'not-effective');
});

test('rules: what counts as short, and what only the buttons have shown', () => {
    const { findStartBlock, findFailure, plan } = controlsPolicy;
    const full = (bar, right, more = {}) => {
        const snapshot = snapshotOf({ player: box(0, 0, 923.4, 411.4), bar: box(12, 353, bar, 58), right: box(right, 363, 152, 48) });
        return { ...snapshot, playerParts: { ...snapshot.playerParts, ...more } };
    };
    // The room ends at 911.4.
    assert.equal(findStartBlock(full(876, 736)), 'controls-fit', '23.4 before it, as a margin can be');
    assert.equal(findStartBlock(full(875, 735)), null);
    assert.deepEqual(plan(full(875, 735)).width, 899.4);
    assert.deepEqual([findFailure(full(576, 436)), findFailure(full(576, 759.4))], ['not-effective', null]);
    // The bar is right, and the buttons are not at its end: held for this width only.
    const seen = plan(full(899, 436));
    assert.deepEqual([seen.width, seen.isOff], [899.4, true]);
    assert.equal(plan(full(899, 759.4), seen).isOff, true, 'it cannot be seen any more, so it stays');
    assert.equal(plan({ ...full(1000, 759.4), elements: { ...full(976, 860).elements, player: box(0, 0, 1000, 411.4) } }, seen), null, 'another width');
    // The text of the time reaches under the right group.
    assert.equal(findStartBlock(full(899, 759.4, { time: { left: 650, width: 110 } })), 'controls-fit');
    assert.equal(findStartBlock(full(899, 759.4, { time: { left: 650, width: 112 } })), null);
});

test('rules: less wide buttons, within limits, and with what comes later', () => {
    const { plan, toOperations } = controlsPolicy;
    const at = (player, time, count = 3) => {
        const left = [48, 48, 48, 48, time + 32].map((width, index) => ({ left: 16 + index * 56, top: 363, width, height: 48 }));
        const snapshot = snapshotOf({ player: box(0, 0, player, 411.4), left, right: box(760, 363, count * 48 + 8, 48) });
        return { ...snapshot, playerParts: { ...snapshot.playerParts, time: { left: 256, width: time }, right: Array(count).fill({ left: 0, top: 363, width: 48, height: 48 }) } };
    };
    assert.equal(plan(at(521.4, 113)).button, null, 'without the gaps all fits');
    const values = plan(at(440, 113));
    assert.deepEqual([values.isTight, values.button], [true, 41]);
    assert.equal(plan(at(380, 113)).button, 36, 'not less');
    assert.equal(plan(at(440, 113), values).need, values.need);
    assert.deepEqual([plan(at(440, 133), values).button, plan(at(440, 113, 4), values).button], [38, 36]);
    assert.equal(plan(at(440, 30), values).button, null);
    assert.deepEqual(toOperations(values).map(({ name, value }) => [name, value]), [
        ['--ynv-controls-width', '416px'], ['--ynv-controls-button', '41px'], ['data-ynv-fullscreen-controls', 'tight narrow']]);
    // Placed for a finger the buttons are not in this row, and keep their size.
    const placed = at(440, 113);
    placed.playerParts.places = 'fullscreen';
    assert.deepEqual([plan(placed).isTight, plan(placed).button], [true, null]);
    // A box that has given way already, with its text cut off, needs as much.
    const cut = at(440, 113);
    cut.playerParts.left[4].width = 24;
    assert.equal(plan(cut).button, 41);
});

test('rules: half a pixel changes nothing that is written', () => {
    const values = controlsPolicy.plan(snapshotOf());
    assert.deepEqual([values.width, values.isTight], [497.4, false]);
    assert.equal(controlsPolicy.plan(snapshotOf({ player: box(0, 0, 521.8, 411.4) }), values).width, 497.4);
    assert.equal(controlsPolicy.plan(snapshotOf({ player: box(0, 0, 522.4, 411.4) }), values).width, 498.4);
    assert.equal(controlsPolicy.plan({ ...snapshotOf(), playerParts: { left: [], flexible: [], above: [] } }).isTight, false);
});

test('rules: when the button is in the way, and where it goes', () => {
    const { plan, findBlock, findStartBlock, findFailure } = gridPolicy;
    const left = (width) => [{ left: 16, top: 363, width, height: 48 }];
    // 16 + 108 + 112 = 236 < 236.7.
    assert.deepEqual([findStartBlock(snapshotOf({ left: left(108) })), plan(snapshotOf({ left: left(108) }))], ['enough-room', null]);
    const taken = snapshotOf({ left: left(109) });
    assert.equal(findStartBlock(taken), null);
    const values = plan(taken);
    assert.deepEqual(values, { x: -224.7, y: -95, value: 'raised', own: { width: 48, height: 48, below: 10 } });
    assert.equal(findStartBlock(snapshotOf({ flexible: [{ left: 70, top: 363, width: 20, height: 48 }] })), null, 'a chapter');
    // The right group is about to come to 357.4, wherever it is now.
    assert.equal(findStartBlock(snapshotOf({ grid: box(302, 363, 48, 48) })), null);
    assert.equal(findStartBlock(snapshotOf({ grid: box(301, 363, 48, 48) })), 'enough-room');
    // Where the group really is, when it is not at the end of the player.
    const early = { player: box(0, 0, 923.4, 411.4), grid: box(437.7, 363, 48, 48) };
    assert.equal(findStartBlock(snapshotOf({ ...early, right: box(493, 363, 152, 48) })), null);
    assert.equal(findStartBlock(snapshotOf({ ...early, right: box(494, 363, 152, 48) })), 'enough-room');
    // Moved: judged by where the page would put it, and it needs twice the room to go back.
    const moved = (width, player) => snapshotOf({ left: left(width), grid: box(12, 268, 48, 48), ...(player && { player: box(0, 0, player, 411.4) }) });
    assert.equal(plan(moved(100), values), values);
    assert.equal(plan(moved(0), values), values);
    assert.equal(plan(snapshotOf({ left: [], grid: box(12, 268, 48, 48) }), values), null, 'nothing left there');
    assert.equal(plan(moved(100, 521.8), values), values, 'half a pixel');
    assert.deepEqual(plan(moved(100, 600), values), { ...values, x: -264 });
    assert.equal(plan(taken, values), values, 'also where it has no effect');
    assert.equal(findFailure(moved(100)), null);
    assert.equal(findFailure(taken), 'not-effective');
    assert.equal(findFailure(snapshotOf({ grid: box(12, 280, 48, 48) })), 'not-effective', 'on the seek bar');
    assert.equal(findFailure(snapshotOf({ grid: box(12, -10, 48, 48) })), 'not-effective', 'cut off');
    assert.equal(findFailure(snapshotOf({ grid: box(12, 268, 48, 48), above: [{ left: 50, top: 300, width: 50, height: 60 }] })), 'not-effective');
    const listOpen = { ...taken, playerParts: { ...taken.playerParts, isGridOpen: true } };
    assert.equal(findBlock(listOpen), 'list-open');
    assert.notEqual(gridPolicy.describeSituation(listOpen), gridPolicy.describeSituation(taken));
    for (const grid of [box(0, 0, 0, 0), { status: 'NOT_RENDERED', rect: null }]) {
        const gone = snapshotOf({ left: left(230), grid });
        assert.deepEqual([findBlock(gone), findStartBlock(gone)], ['no-button', 'button-hidden']);
        const hidden = { ...gone, playerParts: { ...gone.playerParts, isAutoHidden: true } };
        assert.deepEqual([findBlock(hidden), findStartBlock(hidden), plan(hidden), findFailure(hidden)], [null, 'button-hidden', null, null]);
        assert.equal(plan(hidden, values), values, 'as it was');
    }
    assert.equal(findBlock(snapshotOf({ player: box(500, 0, 521.4, 411.4) })), 'player-outside-viewport');
});

test('rules: held upright, where the controls have no places for a finger, it leaves the time too', () => {
    const { plan, findBlock, findStartBlock, findFailure } = gridPolicy;
    // A video above the chat, 411 wide. The page lifts its bar by a part of the recommendations.
    const upright = (lift, grid = null, { width = 411, height = 231 } = {}) => {
        const [low, middle] = [height - lift, width / 2 - 24];
        return snapshotOf({
            view: [width, 823], player: box(0, 0, width, height), bar: box(12, low - 72, width - 24, 72), right: box(width - 160, low - 48, 148, 48),
            left: [{ left: 12, top: low - 48, width: 48, height: 48 }, { left: 112, top: low - 48, width: 121, height: 48 }],
            grid: grid ?? box(middle, low - 59, 48, 48)
        });
    };
    const placeOf = (snapshot) => {
        assert.deepEqual([findBlock(snapshot), findStartBlock(snapshot)], [null, null]);
        const { x, y, value } = plan(snapshot);
        const { left, top } = snapshot.elements.gridButton.rect;
        assert.equal(value, 'upright');
        return [left + x, top + y];
    };
    assert.equal(findFailure(upright(70)), 'not-effective', 'where the page has it, on the time');
    // 89 to the bar: 37 above it, and the left end belongs to the button that unfolds the others.
    assert.deepEqual(placeOf(upright(70)), [181.5, 4]);
    assert.equal(findFailure(upright(70, box(181.5, 4, 48, 48))), null);
    // With less it comes closer to the seek bar, but not onto it, and stays in the player.
    assert.deepEqual(placeOf(upright(78)), [181.5, 0]);
    assert.equal(findFailure(upright(78, box(181.5, 0, 48, 48))), null);
    assert.equal(findFailure(upright(90, box(181.5, 0, 48, 48))), 'not-effective', 'no room at all: as the page has it');
    // The left end where that is free, as on a screen on its side: from 60 below the upper edge on.
    assert.deepEqual(placeOf(upright(14)), [12, 60]);
    assert.deepEqual(placeOf(upright(15)), [181.5, 59]);
    assert.deepEqual(placeOf(upright(12, null, { width: 320, height: 218 })), [136, 49]);
    assert.deepEqual(placeOf(upright(0, null, { height: 823 })), [12, 666]);
    const short = { ...upright(70), playerParts: { ...upright(70).playerParts, left: [{ left: 12, top: 113, width: 20, height: 48 }] } };
    assert.deepEqual([findStartBlock(short), plan(short)], ['enough-room', null]);
    // On its side nothing unfolds there: the left end, however low the player is.
    const across = plan({ ...upright(70), clientViewport: { width: 823, height: 411 } });
    assert.deepEqual([across.value, 181.5 + across.x, 102 + across.y], ['raised', 12, 4]);
    // What was in its way on a screen on its side is no reason to stay away here.
    assert.deepEqual([upright(70), snapshotOf()].map(gridPolicy.describeScope), ['upright', 'across']);
});

test('the style sheets: only in fullscreen and landscape, only what is marked, never the seek bar', () => {
    for (const [file, mark] of [['fullscreen-controls', 'data-ynv-fullscreen-controls'], ['fullscreen-grid', 'data-ynv-fullscreen-grid']]) {
        const css = fs.readFileSync(path.join(__dirname, `../src/${file}.css`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        assert.match(css.trim(), /^@media \(orientation: landscape\) \{[\s\S]*\}$/);
        const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*:[^{}]*;/g)].map(([, selector]) => selector.replace(/@media[^{]*/, '').trim());
        assert.ok(selectors.length >= 2);
        for (const selector of selectors) {
            assert.ok(selector.startsWith(':root:fullscreen ') && selector.includes(`[${mark}`), selector);
            assert.doesNotMatch(selector, /progress|seek|scrubber|,/);
        }
        assert.doesNotMatch(css, /(display|visibility|opacity|scale|zoom):|scale\(/);
    }
});
