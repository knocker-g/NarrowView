// What a normal change of the page may cost: nothing that was found out in one place counts in
// another one, and a correction that has worked is back as soon as the page allows it. That a
// correction which does not work is given up stays as it is.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { POLICIES } = require('../src/touch-controls-policy.js');
const { UPRIGHT, TURNED, createTouchPage } = require('./fixtures/touch-page.js');

function open({ place = UPRIGHT, before, edit } = {}) {
    const page = createTouchPage({});
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.input.isFinger = true;
    page.arrange(place);
    before?.(page);
    loadProduct(page.window, { edit });
    page.wait();
    const runtime = page.window.YouTubeNarrowViewRuntime;
    return Object.assign(page, {
        runtime,
        has: (name) => page.player.getAttribute(`data-ynv-${name}`) !== null,
        change(overrides) { if (overrides) page.arrange(overrides); page.window.emit('resize'); page.wait(); },
        soon() { page.window.emit('resize'); page.browser.runFrame(); page.browser.runFrame(); }
    });
}

// Until it is no longer tried in this place.
function fail(session) {
    session.input.isEffective = false;
    session.input.arePlacesEffective = false;
    for (const place of [UPRIGHT, { ...UPRIGHT, player: [0, 56, 411.4, 260] }, UPRIGHT, { ...UPRIGHT, player: [0, 56, 411.4, 280] }]) session.change(place);
}

test('given up on the page: tried again in fullscreen, and again on the page', () => {
    const session = open();
    fail(session);
    session.input.isEffective = true;
    session.input.arePlacesEffective = true;
    session.change(UPRIGHT);
    assert.deepEqual([session.has('open-controls'), session.has('control-places')], [false, false], 'given up here');
    session.enter({ view: [923.4, 411.4], player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4] });
    session.wait();
    assert.deepEqual([session.has('open-controls'), session.has('control-places')], [true, true]);
    session.leave();
    session.wait();
    assert.deepEqual([session.has('open-controls'), session.has('control-places')], [true, true]);
});

test('what never works is not tried without an end, however often the user goes there', () => {
    const session = open({ before: (page) => { page.input.isEffective = false; page.input.arePlacesEffective = false; } });
    const count = () => session.player.writes;
    const spent = [];
    for (let turn = 0; turn < 14; turn += 1) {
        const before = count();
        session.enter(TURNED);
        session.wait();
        session.leave();
        session.wait();
        spent.push(count() - before);
    }
    assert.ok(spent[0] > 0);
    // Only what stands without a check of its own is still written when it comes and goes.
    assert.ok(spent.at(-1) < spent[1], spent.join());
    assert.equal(spent.at(-1), spent.at(-2));
    assert.equal(session.has('open-controls'), false);
});

test('a passing state of the page takes the marks back, and they are there again with the next measurement', () => {
    const session = open();
    assert.equal(session.has('control-places'), true);
    const { classes } = session.player;
    session.arrange({ ...UPRIGHT, player: [0, 56, 90, 60] });
    session.soon();
    assert.equal(session.has('control-places'), false);
    session.arrange(UPRIGHT);
    session.player.classes = classes;
    session.soon();
    assert.deepEqual([session.has('touch-controls'), session.has('control-places')], [true, true], 'without waiting until it has settled');
    session.wait();
    assert.equal(session.has('control-places'), true);
});

test('the places wait for the larger buttons, which can come later, and it is no failure of theirs', () => {
    const isLate = "findStartBlock: () => (global.isLate ? 'late' : null),";
    const session = open({
        before: (page) => { page.window.isLate = true; },
        edit: { 'src/touch-controls-policy.js': (source) => source.replace('findStartBlock: () => null,', isLate) }
    });
    for (const height of [240, 250, 260, 270]) session.change({ ...UPRIGHT, player: [0, 56, 411.4, height] });
    assert.deepEqual([session.has('touch-controls'), session.has('control-places')], [false, false], 'no mark that has no effect');
    session.window.isLate = false;
    session.change(UPRIGHT);
    assert.deepEqual([session.has('touch-controls'), session.has('control-places')], [true, true]);
});

test('a button that another correction makes narrower on purpose is no failure of the larger ones', () => {
    const { findFailure } = POLICIES.find(({ FEATURE }) => FEATURE === 'touchControls');
    const failureOf = (width, height, isNarrowed) => findFailure({ touchControls: { play: { width, height }, isNarrowed } });
    assert.deepEqual([failureOf(48, 48, false), failureOf(36, 48, true), failureOf(0, 0, false)], [null, null, null]);
    assert.deepEqual([failureOf(36, 48, false), failureOf(32, 32, true), failureOf(48, 40, true)], ['not-effective', 'not-effective', 'not-effective']);
});
