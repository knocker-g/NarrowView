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
    page.root.querySelectorAll('*').filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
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

test('the button between the groups: kept in the row where there is room, raised above it where there is none', () => {
    for (const [left, chapter, row, grid] of [
        [['play'], 0, 'active', null], // it is in nobody's way
        [['play', 'next', 'mute', 'time'], 0, 'active', 'active'],
        [['play', 'next', 'mute', 'time'], 200, 'active', 'active'], // the title gives way
        [FULL, 0, 'active', 'raised']
    ]) {
        const session = enter({ left, chapter });
        assert.deepEqual(session.marks(), [row, grid], left.join());
        assert.equal(session.buttons.hasOverlap(), false, left.join());
        assert.deepEqual(reachable(session), ['subtitles', 'settings', 'exit']);
        if (grid === 'raised') {
            const { top, height } = session.buttons.read(session.buttons.gridButton);
            assert.ok(top + height <= session.buttons.read(session.buttons.bar).top - 11.9, 'clear of the seek bar');
        }
    }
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

test('it is not raised onto what comes up above the row', () => {
    const session = enter({ left: FULL });
    const { buttons } = session;
    const place = buttons.read(buttons.gridButton);
    buttons.state.above = { left: place.left - 60, top: place.top - 10, width: 80, height: 60 };
    session.change();
    const { left, width } = buttons.read(buttons.gridButton);
    const [from, to] = [buttons.state.above.left, buttons.state.above.left + 80];
    assert.ok(left >= to || left + width <= from);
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

test('the gaps also go to keep the place of the button in the row', () => {
    // 272 without the gaps, 308 with them, in 281.
    const session = enter({ left: FULL, time: 80 });
    assert.deepEqual([session.marks(), session.buttons.hasOverlap()], [['tight', 'active'], false]);
});

test('without a panel the page keeps its own places, also where they overlap', () => {
    const session = open({ left: FULL, time: 300 });
    session.enter(CLOSED);
    session.wait();
    assert.deepEqual([session.buttons.hasOverlap(), session.isClean()], [true, true]);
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
        assert.equal(session.isClean(), true);
        assert.equal(session.buttons.read(session.buttons.rightControls).left, 760);
        session.change({});
        assert.deepEqual(session.marks(), ['active', 'raised']);
    }
    assert.deepEqual(session.told, []);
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
    // Upright in fullscreen the page has another layout, which is left alone.
    session.change({ view: [411.4, 923.4], player: [0, 0, 411.4, 231], chat: [0, 231, 411.4, 692] });
    assert.equal(session.isClean(), true);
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

test('hidden for a while by the page itself: everything stays, and is right at once when it comes back', () => {
    for (const time of [100, 80]) { // raised, and in the row
        const session = enter({ left: FULL, time });
        const { state, controlRow, gridButtons } = session.buttons;
        const before = [session.marks(), controlRow.writes, gridButtons.writes];
        const measured = session.runtime.getStatus().revision;
        for (let count = 1; count <= 3; count += 1) {
            session.player.classes = ['ytp-autohide'];
            state.hasGrid = false;
            session.wait();
            assert.deepEqual([session.marks(), controlRow.writes, gridButtons.writes], before);
            session.player.classes = [];
            state.hasGrid = true;
            assert.equal(session.buttons.hasOverlap(), false, 'before anything is measured');
            session.wait();
            assert.deepEqual([session.marks(), controlRow.writes, gridButtons.writes], before);
        }
        assert.equal(session.runtime.getStatus().revision, measured + 6, 'one measurement each time');
    }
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

test('rules: half a pixel changes nothing that is written', () => {
    const values = controlsPolicy.plan(snapshotOf());
    assert.deepEqual([values.width, values.reserve, values.isTight], [497.4, 64, false]);
    assert.equal(controlsPolicy.plan(snapshotOf({ player: box(0, 0, 521.8, 411.4) }), values).width, 497.4);
    assert.equal(controlsPolicy.plan(snapshotOf({ player: box(0, 0, 522.4, 411.4) }), values).width, 498.4);
    assert.equal(controlsPolicy.plan(snapshotOf({ grid: box(0, 0, 0, 0) })).reserve, 0);
    assert.equal(controlsPolicy.plan({ ...snapshotOf(), playerParts: { left: [], flexible: [], above: [] } }).isTight, false);
});

test('rules: the nearest free place, and none when there is none', () => {
    const { plan, findBlock, findStartBlock } = gridPolicy;
    const right = box(357.4, 363, 152, 48);
    const left = [{ left: 16, top: 363, width: 230, height: 48 }];
    assert.equal(findStartBlock(snapshotOf({ right })), 'no-overlap');
    const taken = snapshotOf({ right, left });
    assert.equal(findStartBlock(taken), null);
    assert.deepEqual(plan(taken), { x: 15.3, y: 0, isRaised: false }, '6 beside its neighbour');
    const before = snapshotOf({ left, right: box(280, 363, 152, 48), player: box(0, 0, 600, 411.4), grid: box(276, 363, 48, 48) });
    assert.equal(plan(before).isRaised, true, 'not to 438, where the right group is about to come');
    const values = plan(taken);
    const moved = snapshotOf({ right, left, grid: box(252, 363, 48, 48) });
    assert.equal(plan(moved, values), values, 'judged by where the page has put it, not by where it is');
    assert.equal(gridPolicy.findFailure(moved), null);
    assert.equal(gridPolicy.findFailure(taken), 'not-effective');
    assert.equal(plan(snapshotOf({ right, grid: box(252, 363, 48, 48) }), values), null, 'no longer needed');
    const full = [{ left: 16, top: 363, width: 320, height: 48 }];
    assert.deepEqual(plan(snapshotOf({ right, left: full })), { x: 0, y: -70, isRaised: true });
    // 306 to 354 would be free now, but not once the right group has come to 357.4.
    assert.equal(plan(snapshotOf({ left: [{ left: 16, top: 363, width: 284, height: 48 }] })).isRaised, true);
    assert.equal(plan(snapshotOf({ right, left: full, above: [{ left: 0, top: 200, width: 521, height: 150 }] })), null);
    const listOpen = { ...taken, playerParts: { ...taken.playerParts, isGridOpen: true } };
    assert.equal(findBlock(listOpen), 'list-open');
    assert.notEqual(gridPolicy.describeSituation(listOpen), gridPolicy.describeSituation(taken));
    const wide = snapshotOf({ right, left, player: box(0, 0, 923.4, 411.4) });
    assert.deepEqual([findStartBlock(wide), plan(wide), plan(wide, values)], ['controls-fit', null, null]);
    for (const grid of [box(0, 0, 0, 0), { status: 'NOT_RENDERED', rect: null }]) {
        const gone = snapshotOf({ right, left, grid });
        assert.deepEqual([findBlock(gone), findStartBlock(gone)], ['no-button', 'button-hidden']);
        const hidden = { ...gone, playerParts: { ...gone.playerParts, isAutoHidden: true } };
        assert.deepEqual([findBlock(hidden), findStartBlock(hidden), plan(hidden), gridPolicy.findFailure(hidden)], [null, 'button-hidden', null, null]);
        assert.equal(plan(hidden, values), values, 'as it was');
    }
    assert.equal(findBlock(snapshotOf({ view: [411, 923] })), 'not-landscape');
    assert.equal(findBlock(snapshotOf({ player: box(500, 0, 521.4, 411.4) })), 'player-outside-viewport');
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
