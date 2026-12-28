// What a normal change of the page may cost: nothing that was found out in one place counts in
// another one, and a correction that has worked is back as soon as the page allows it. That a
// correction which does not work is given up stays as it is.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites } = require('./fixtures/fake-browser.js');
const { POLICIES } = require('../src/touch-controls-policy.js');
const { createSettledCorrection } = require('../src/settled-correction.js');
const menu = require('../src/settings-menu-policy.js');
const video = require('../src/fullscreen-video-policy.js');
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

// One correction alone: nothing around it but what the test says.
function drive(options) {
    const applied = new Set();
    const told = [];
    let handlers = null;
    let timer = null;
    const lifecycle = {
        subscribe(given) { handlers = given; return () => {}; },
        after(run) { timer = run; return () => { timer = null; }; },
        guard: (run) => run,
        requestMeasure: () => true
    };
    const controller = {
        isApplied: (name) => applied.has(name),
        apply(name) { const state = applied.has(name) ? 'UNCHANGED' : 'APPLIED'; applied.add(name); return { state, reason: 'written' }; },
        cleanup: (name) => applied.delete(name)
    };
    const policy = {
        findBlock: () => null, findStartBlock: () => null, plan: (snapshot, applied) => applied ?? {}, toOperations: () => [], findFailure: ({ failure }) => failure,
        describeCondition: () => 'here', describeSituation: () => 'same', isForeign: () => true, isOrdinaryPause: () => true, ...options
    };
    const correction = createSettledCorrection({
        lifecycle, controller, policy, feature: 'own', adapter: { readIdentity: () => ({}), read: () => null }, findOutOfScope: () => null,
        probe: ({ state, reason }) => told.push(`${state}:${reason}`)
    });
    handlers.context({ targetKey: 'one' });
    const measure = ({ block = null, failure = null, part = 'page' } = {}) => handlers.result({
        snapshot: { targetBinding: 'MATCH', failure, part, identity: {} }, featureApplicability: { own: 'APPLICABLE' },
        eligibility: { own: { state: block ? 'BLOCKED' : 'ELIGIBLE', reason: block } }
    });
    return {
        applied, told, correction, measure,
        settle(page) { const run = timer; timer = null; run?.(); measure(page); }
    };
}

test('what has waited for another one through a settled page starts with it, and going with it is no failure', () => {
    const page = drive({ needs: 'other' });
    page.measure();
    page.settle();
    assert.deepEqual([page.applied.has('own'), page.told.at(-1)], [false, 'BLOCKED:waits-for-another']);
    page.applied.add('other');
    page.measure();
    assert.equal(page.applied.has('own'), true, 'the page has settled already');
    for (let turn = 0; turn < 3; turn += 1) {
        page.applied.delete('other'); // before this one was confirmed
        page.measure();
        assert.deepEqual([page.applied.has('own'), page.correction.getStatus().failedTrials], [false, 0]);
        page.applied.add('other');
        page.settle();
        assert.equal(page.applied.has('own'), true);
    }
});

test('it comes back at once only while it works: after a failure the page has to settle again', () => {
    const page = drive({ resumes: true, describeCondition: ({ part }) => part });
    page.measure();
    assert.equal(page.applied.has('own'), false, 'never before it has worked');
    page.settle();
    page.settle();
    assert.equal(page.told.at(-1), 'APPLIED:confirmed');
    page.measure({ block: 'too-small' });
    page.measure();
    assert.equal(page.applied.has('own'), true);
    page.settle({ failure: 'no-effect' });
    assert.equal(page.applied.has('own'), false);
    page.measure({ part: 'other' });
    assert.equal(page.applied.has('own'), false);
});

test('beside another panel it is judged once that has been fitted, and only once later', () => {
    const page = drive({ resumes: true, settlesWithPart: true, describeScope: ({ part }) => part, describeSituation: ({ part }) => part });
    const unfitted = { part: 'playlist', failure: 'panel-on-seek-bar' };
    page.measure();
    page.settle();
    page.settle();
    assert.equal(page.told.at(-1), 'APPLIED:confirmed');
    page.measure(unfitted);
    page.settle(unfitted); // another correction starts with the same measurement
    page.settle({ part: 'playlist' });
    assert.deepEqual([page.applied.has('own'), page.correction.getStatus().failedTrials], [true, 0]);
    // The same where it is back before the page has settled, as after a turn.
    page.measure({ block: 'not-landscape' });
    page.measure(unfitted);
    page.settle(unfitted);
    page.settle({ part: 'playlist' });
    assert.deepEqual([page.applied.has('own'), page.correction.getStatus().failedTrials], [true, 0]);
    // What does not get better is a failure all the same.
    page.measure({ part: 'info', failure: 'panel-on-seek-bar' });
    page.settle({ part: 'info', failure: 'panel-on-seek-bar' });
    page.settle({ part: 'info', failure: 'panel-on-seek-bar' });
    assert.equal(page.applied.has('own'), false);
});

test('a block of its own before it is confirmed ends that too', () => {
    const page = drive({ resumes: true, isForeign: (block) => block !== 'left-the-view', isOrdinaryPause: () => false });
    page.measure();
    page.settle();
    page.settle();
    page.measure({ block: 'too-small' });
    page.measure();
    assert.equal(page.applied.has('own'), true);
    page.measure({ block: 'left-the-view' });
    page.measure();
    assert.deepEqual([page.applied.has('own'), page.correction.getStatus().failedTrials], [false, 1]);
});

test('what failed beside one panel says nothing about another one, and no panel tells nothing', () => {
    const missing = { status: 'MISSING' };
    const shown = { status: 'MEASURED', rect: { left: 600, top: 0, width: 300, height: 400 } };
    const page = (playlist, infoPanel) => ({
        clientViewport: { width: 900, height: 400 }, fullscreen: { state: 'DOCUMENT' },
        elements: { nativeChat: missing, playlist, playlistPanel: playlist, infoPanel },
        stage: { playlist: { status: 'MEASURED', isVisible: true, isCollapsed: false }, info: { status: 'MEASURED', isVisible: true } }
    });
    const scopes = [page(shown, missing), page(missing, shown), page(missing, missing)].map((snapshot) => video.describeScope(snapshot));
    assert.deepEqual(scopes, ['playlist', 'info', null]);
});

test('the middle is that of the part that can be seen, and a menu elsewhere is a failure', () => {
    const { plan, findFailure } = menu.POLICIES.find(({ FEATURE }) => FEATURE === 'menuCentre');
    const rect = { left: 0, top: 0, width: 900, height: 400 };
    const page = (box) => ({
        clientViewport: { width: 600, height: 400 }, fullscreen: { state: 'NONE' }, elements: { player: { rect } },
        touchControls: { isSetAside: false, menu: { isOpen: true, box } }
    });
    const values = plan(page(null), null);
    assert.deepEqual([values.x, values.y, values.end], [300, 200, 540]);
    const failureOf = (left, top) => findFailure(page({ left, top, width: 300, height: 200 }), { values });
    assert.deepEqual([failureOf(150, 100), failureOf(190, 100), failureOf(150, 140), failureOf(150, 230)], [null, 'not-effective', 'not-effective', 'outside-player']);
});
