// A failing subscriber must not affect other subscribers or lifecycle cleanup.
const test = require('node:test');
const assert = require('node:assert/strict');
const featureCapability = require('../src/feature-capability.js');
const { createMutationController } = require('../src/mutation-controller.js');
const { createLedger } = require('../src/mutation-ledger.js');
const { createDiagnostics } = require('../src/diagnostics.js');
const { watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fixtures/fake-browser.js');

const HOME = 'https://www.youtube.com/';
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';
const SECRET = 'SECRET AAAAAAAAAAA';
const KINDS = ['context', 'result', 'release'];

function session({ probe = null, ...options } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: A, root });
    const logged = [];
    browser.window.console = { error: (...args) => logged.push(args.join(' ')) };
    const { lifecycle, adapter } = createConnectedRuntime(browser, { narrowMaxWidthPx: 800, probe, ...options });
    return {
        browser, root, lifecycle, adapter, logged,
        step() { browser.window.emit('resize'); browser.runFrame(); },
        moveTo(href, videoId) {
            browser.navigate(href);
            if (videoId) root.attributes['video-id'] = videoId;
            browser.runFrame();
        }
    };
}

// Counts its notifications and throws for the kinds listed in `failing`.
function subscriber(failing = []) {
    const calls = { context: 0, result: 0, release: 0 };
    const handlers = Object.fromEntries(KINDS.map((kind) => [kind, () => {
        calls[kind] += 1;
        if (failing.includes(kind)) throw new Error(SECRET);
    }]));
    return { calls, failing, ...handlers };
}

function assertNothingLeft({ browser }) {
    assert.deepEqual({
        listeners: browser.listenerCount(), frames: browser.frames.size,
        mutation: browser.observers.mutation.size, resize: browser.observers.resize.size
    }, { listeners: 0, frames: 0, mutation: 0, resize: 0 });
}

for (const kind of KINDS) {
    test(`a ${kind} failure reaches neither other subscribers nor the lifecycle`, () => {
        const context = session();
        const bad = subscriber();
        const [before, after] = [subscriber(), subscriber()];
        [before, bad, after].forEach((item) => context.lifecycle.subscribe(item));
        context.lifecycle.start();
        context.browser.runFrame();
        bad.failing.push(kind);
        context.step();
        assert.notEqual(context.lifecycle.getCurrent(), null);
        context.moveTo(B, 'BBBBBBBBBBB');
        assert.deepEqual(after.calls, before.calls);
        assert.equal(after.calls.result, 3);
        assert.notEqual(context.lifecycle.getCurrent(), null);
        assert.equal(context.lifecycle.destroy(), true);
        assert.deepEqual(after.calls, before.calls);
        assertNothingLeft(context);
    });
}

test('several subscribers can fail in the same notification', () => {
    const context = session();
    const all = [subscriber(KINDS), subscriber(), subscriber(KINDS), subscriber()];
    all.forEach((item) => context.lifecycle.subscribe(item));
    context.lifecycle.start();
    context.browser.runFrame();
    context.step();
    assert.deepEqual(all[1].calls, all[3].calls);
    assert.equal(all[3].calls.result, 2);
    context.lifecycle.destroy();
    assertNothingLeft(context);
});

test('a failing feature is undone while a healthy one stays applied', () => {
    const eligible = Object.fromEntries(featureCapability.FEATURES.map((name) => [name, { state: 'ELIGIBLE' }]));
    const context = session({ featureCapability: { ...featureCapability, evaluateEligibility: () => eligible } });
    const { lifecycle, adapter, root } = context;
    const [details, player] = ['ytd-watch-metadata', '#movie_player'].map((name) => allowWrites(root.querySelector(name)));
    const controller = createMutationController({ lifecycle, adapter, createLedger });
    let isBroken = false;
    const feature = (name, target, attribute, breaks) => ({
        result({ snapshot }) {
            controller.apply(name, snapshot, [{ target, kind: 'attribute', name: attribute, value: 'on' }]);
            if (breaks && isBroken) throw new Error(SECRET);
        },
        release() { controller.cleanup(name); }
    });
    lifecycle.subscribe(feature('playerLayout', 'player', 'data-ynv-bad', true));
    lifecycle.subscribe(feature('detailsLayout', 'details', 'data-ynv-good', false));
    lifecycle.start();
    context.browser.runFrame();
    assert.equal(player.attributes['data-ynv-bad'], 'on');
    isBroken = true;
    context.step();
    assert.equal(player.attributes['data-ynv-bad'], undefined);
    assert.equal(details.attributes['data-ynv-good'], 'on');
    assert.equal(details.writes, 1, 'the healthy feature was never undone and redone');
    const { writes } = player;
    context.step();
    assert.equal(player.writes, writes, 'a broken feature does not flicker on the same target');
    isBroken = false;
    context.moveTo(B, 'BBBBBBBBBBB');
    assert.equal(player.attributes['data-ynv-bad'], 'on', 'it may try again on the next target');
    lifecycle.destroy();
    assert.deepEqual([player.attributes['data-ynv-bad'], details.attributes['data-ynv-good']], [undefined, undefined]);
    assertNothingLeft(context);
});

test('a failed subscriber is released once and stays out until the next target', () => {
    const context = session();
    const bad = subscriber(['result', 'release']);
    context.lifecycle.subscribe(bad);
    context.lifecycle.start();
    bad.calls.release = 0;
    context.browser.runFrame();
    assert.deepEqual([bad.calls.result, bad.calls.release], [1, 1]);
    for (let i = 0; i < 5; i += 1) context.step();
    assert.deepEqual([bad.calls.result, bad.calls.release], [1, 1]);
    context.moveTo(B, 'BBBBBBBBBBB');
    assert.equal(bad.calls.result, 2);
});

test('suspend, resume, SPA exit and restart survive failing subscribers', () => {
    const context = session();
    const { browser, lifecycle } = context;
    const good = subscriber();
    [subscriber(KINDS), good].forEach((item) => lifecycle.subscribe(item));
    lifecycle.start();
    browser.runFrame();
    const listeners = browser.listenerCount();

    browser.window.emit('pagehide');
    assert.equal(lifecycle.getStatus().suspended, true);
    assert.deepEqual([browser.frames.size, browser.observers.mutation.size, browser.observers.resize.size], [0, 0, 0]);
    browser.window.emit('pageshow');
    browser.runFrame();
    assert.equal(good.calls.result, 2);

    context.moveTo(HOME);
    assert.equal(lifecycle.getStatus().pageState, 'NOT_WATCH');
    assert.deepEqual([browser.frames.size, browser.observers.mutation.size, browser.observers.resize.size], [0, 0, 0]);
    context.moveTo(A);
    assert.equal(good.calls.result, 3);

    lifecycle.destroy();
    assertNothingLeft(context);
    assert.equal(lifecycle.start(), true);
    browser.runFrame();
    assert.equal(good.calls.result, 4);
    assert.equal(browser.listenerCount(), listeners);
    lifecycle.destroy();
    assertNothingLeft(context);
});

test('failures are reported by code and kind only', () => {
    const probed = [];
    const context = session({ probe: (name, detail) => name === 'subscriber-failure' && probed.push(detail) });
    context.lifecycle.subscribe(subscriber(['result', 'release']));
    context.lifecycle.start();
    context.browser.runFrame();
    const [initialRelease, result, release] = probed;
    assert.deepEqual(result, { code: 'SUBSCRIBER_FAILED', notification: 'result' });
    assert.deepEqual([initialRelease.notification, release.notification], ['release', 'release']);
    assert.deepEqual(context.logged.slice(0, 2), [
        'YouTubeNarrowView: SUBSCRIBER_FAILED:release', 'YouTubeNarrowView: SUBSCRIBER_FAILED:result'
    ]);
    assert.deepEqual(context.lifecycle.getStatus().failures, { context: 0, result: 1, release: 2, callback: 0, policy: 0, report: 0 });
    assert.doesNotMatch(JSON.stringify([probed, context.logged]), /SECRET|AAAAAAAAAAA/);
});

test('the diagnostic export counts subscriber failures', () => {
    const diagnostics = createDiagnostics({ now: () => 0, enabled: true });
    const context = session({ probe: diagnostics.probe });
    diagnostics.attach(context.lifecycle);
    context.lifecycle.subscribe(subscriber(['result']));
    context.lifecycle.start();
    context.browser.runFrame();
    assert.deepEqual(diagnostics.exportReport().failures, { 'SUBSCRIBER_FAILED:result': 1 });
    assert.equal(context.lifecycle.getStatus().failures.report, 0);
    assert.ok(!diagnostics.exportText().includes('SECRET'));
});

test('a failing report changes nothing else but is still counted', () => {
    const probe = (name) => { if (/failure/.test(name)) throw new Error('report'); };
    const context = session({ probe });
    context.browser.window.console.error = () => { throw new Error('console'); };
    const good = subscriber();
    [subscriber(['result']), good].forEach((item) => context.lifecycle.subscribe(item));
    context.lifecycle.start();
    context.browser.runFrame();
    assert.equal(good.calls.result, 1);
    assert.equal(context.lifecycle.getStatus().failures.report, 2);

    // The shared failure path does not depend on the report either.
    const { release } = good.calls;
    context.root.querySelectorAll = () => { throw new Error('boom'); };
    context.browser.window.emit('resize');
    context.browser.document.querySelectorAll = () => { throw new Error('boom'); };
    assert.throws(() => context.browser.runFrame(), /boom/);
    assert.equal(good.calls.release, release + 1);
    assert.equal(context.lifecycle.getCurrent(), null);
});

test('a shared measurement failure still releases everyone and is not a subscriber failure', () => {
    const probed = [];
    const context = session({ probe: (name) => probed.push(name) });
    const all = [subscriber(['release']), subscriber()];
    all.forEach((item) => context.lifecycle.subscribe(item));
    context.lifecycle.start();
    context.browser.runFrame();
    const releases = all.map(({ calls }) => calls.release);
    context.browser.document.querySelectorAll = () => { throw new Error('boom'); };
    context.browser.window.emit('resize');
    assert.throws(() => context.browser.runFrame(), /boom/);
    assert.deepEqual(all.map(({ calls }) => calls.release), releases.map((count) => count + 1));
    assert.equal(probed.filter((name) => name === 'failure').length, 1);
    assert.equal(context.lifecycle.getStatus().failures.result, 0);
    assert.equal(context.lifecycle.getCurrent(), null);
});

test('a release that asks for work cannot recurse or leave a frame behind', () => {
    const context = session();
    let releases = 0;
    context.lifecycle.subscribe({ release() { releases += 1; context.lifecycle.requestMeasure('resize'); } });
    context.lifecycle.start();
    context.browser.runFrame();
    releases = 0;
    context.moveTo(B, 'BBBBBBBBBBB');
    assert.equal(releases, 1);
    context.lifecycle.destroy();
    assert.equal(releases, 2);
    assertNothingLeft(context);
});

for (const kind of KINDS) {
    test(`destroying from a ${kind} notification leaves nothing behind`, () => {
        const context = session();
        let armed = false;
        const later = { applied: false, context() { this.applied = true; }, result() { this.applied = true; }, release() { this.applied = false; } };
        context.lifecycle.subscribe({ [kind]() { if (armed) context.lifecycle.destroy(); } });
        context.lifecycle.subscribe(later);
        context.lifecycle.start();
        context.browser.runFrame();
        armed = true;
        context.moveTo(B, 'BBBBBBBBBBB');
        assert.equal(context.lifecycle.getStatus().running, false);
        assert.equal(later.applied, false, 'nothing is applied after the release');
        assertNothingLeft(context);
    });
}

test('a failing subscriber that destroys the runtime in its own release still releases the others', () => {
    const context = session();
    const [before, after] = [subscriber(), subscriber()];
    let armed = false;
    let ownReleases = 0;
    context.lifecycle.subscribe(before);
    context.lifecycle.subscribe({
        result() { if (armed) throw new Error(SECRET); },
        release() { if (armed) { ownReleases += 1; context.lifecycle.destroy(); } }
    });
    context.lifecycle.subscribe(after);
    context.lifecycle.start();
    context.browser.runFrame();
    const releases = before.calls.release;
    armed = true;
    context.step();
    assert.deepEqual([before.calls.release, after.calls.release, ownReleases], [releases + 1, releases + 1, 1]);
    assertNothingLeft(context);
});

test('destroying inside the measuring frame does not reconnect observers', () => {
    const context = session();
    let armed = false;
    context.lifecycle.subscribe({ context() { if (armed) context.lifecycle.destroy(); } });
    context.lifecycle.start();
    armed = true;
    context.browser.runFrame();
    assertNothingLeft(context);
});

test('destroying from a release does not revive the page state', () => {
    const context = session();
    let armed = false;
    context.lifecycle.subscribe({ release() { if (armed) context.lifecycle.destroy(); } });
    context.lifecycle.start();
    context.browser.runFrame();
    armed = true;
    context.browser.navigate(B);
    assert.equal(context.lifecycle.getStatus().pageState, null);
});

// --- the lifecycle as one feature gets it ---

const VIDEOS = ['B', 'C', 'D', 'E'].map((id) => id.repeat(11));
const showVideo = (context, id) => context.moveTo(`https://www.youtube.com/watch?v=${id}`, id);

test('a subscriber without a feature is tried again on every video', () => {
    const context = session();
    const broken = subscriber(['result']);
    context.lifecycle.subscribe(broken);
    context.lifecycle.start();
    VIDEOS.forEach((id) => showVideo(context, id));
    assert.equal(broken.calls.result, VIDEOS.length);
    assert.deepEqual({ ...context.lifecycle.getStatus().features }, {});
});

test('a failure that a feature tells itself ends in one release after its work, and is told once', () => {
    const context = session();
    const steps = [];
    const scope = context.lifecycle.createScope('some', { undo: () => steps.push('undo') });
    scope.subscribe({
        result() {
            scope.noteFailure();
            scope.noteFailure();
            steps.push('worked');
        },
        release: () => steps.push('release')
    });
    const other = subscriber();
    context.lifecycle.subscribe(other);
    context.lifecycle.start();
    VIDEOS.slice(0, 2).forEach((id) => showVideo(context, id));
    steps.length = 0;
    showVideo(context, VIDEOS[2]);
    assert.deepEqual(steps, ['release', 'worked', 'release', 'undo'], 'of the video before, and of itself');
    scope.noteFailure();
    showVideo(context, VIDEOS[3]);
    context.step();
    context.lifecycle.destroy();
    assert.equal(steps.length, 4, 'it hears of nothing any more');
    assert.equal(context.logged.filter((line) => line.includes('FEATURE_RETIRED:some')).length, 1);
    assert.equal(other.calls.result, 5);
});

test('a rule that throws ends what its feature has under way, before the others hear of the result', () => {
    let isBroken = false;
    const steps = [];
    const context = session({ policies: { playerLayout: () => { if (isBroken) throw new Error(SECRET); return null; } } });
    const scope = context.lifecycle.createScope('playerLayout', { undo: () => steps.push('undo') });
    scope.subscribe({ result: () => steps.push('result'), release: () => steps.push('release') });
    context.lifecycle.subscribe({ result: () => steps.push('other') });
    context.lifecycle.start();
    context.browser.runFrame();
    steps.length = 0;
    isBroken = true;
    context.step();
    assert.deepEqual(steps, ['release', 'undo', 'other']);
    isBroken = false;
    context.step();
    assert.deepEqual(steps.slice(3), ['other'], 'not again on this video');
    showVideo(context, VIDEOS[0]);
    assert.ok(steps.includes('result'));
});
