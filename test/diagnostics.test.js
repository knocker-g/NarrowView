const test = require('node:test');
const assert = require('node:assert/strict');
const { createDiagnostics, EVENTS } = require('../src/diagnostics.js');
const { watchRoot, chatFrame, createBrowser, createRuntime } = require('./fixtures/fake-browser.js');

const HOME = 'https://www.youtube.com/';
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';

function session({
    href = A, rootOptions, root = watchRoot('AAAAAAAAAAA', rootOptions), prepare,
    enabled = true, limit, runtimeOptions, start = true, ...browserOptions
} = {}) {
    const browser = createBrowser({ href, root, ...browserOptions });
    prepare?.(browser, root);
    let clock = 0;
    const diagnostics = createDiagnostics({ now: () => (clock += 1), enabled, limit });
    const runtime = createRuntime(browser, { probe: diagnostics.probe, trace: enabled, ...runtimeOptions });
    diagnostics.attach(runtime);
    if (start) {
        runtime.start();
        browser.runFrame();
    }
    return { browser, runtime, root, diagnostics, report: () => diagnostics.exportReport() };
}

const codes = (report) => report.findings.map(({ code, at }) => (at ? `${code}@${at}` : code));

test('page zoom keeps enough precision to compare devices', () => {
    const { measurement } = session({
        prepare: ({ window }) => { window.visualViewport.scale = 0.34333; window.devicePixelRatio = 2.625; }
    }).report();
    assert.equal(measurement.visualViewport.scale, 0.343);
    assert.equal(measurement.trace.devicePixelRatio, 2.625);
});

test('a healthy watch page stops only at the undecided threshold', () => {
    const report = session().report();
    assert.equal(report.stopPoint, 'THRESHOLD_UNDECIDED');
    assert.deepEqual(codes(report), ['THRESHOLD_UNDECIDED', 'POLICY_NOT_IMPLEMENTED']);
    assert.equal(report.measurementState, 'CURRENT');
    assert.deepEqual(report.measurement.elements.nativeChat.rect, [420, 0, 412, 500]);
    assert.deepEqual(report.measurement.elements.player.candidates, { '#movie_player': [1, 1] });
    assert.equal(report.measurement.trace.pageManager.status, 'MEASURED');
    assert.equal(report.measurement.eligibility.playerLayout.reason, 'applicability:threshold-undecided');
    assert.equal(report.navigation.result, 'NOT_EXERCISED');
});

test('unimplemented stages are never reported as success', () => {
    const report = session({ runtimeOptions: { narrowMaxWidthPx: 500 } }).report();
    assert.equal(report.stopPoint, 'POLICY_NOT_IMPLEMENTED');
    assert.deepEqual(report.policy, { state: 'NOT_IMPLEMENTED' });
    assert.deepEqual(report.mutation, { state: 'NOT_IMPLEMENTED', applied: null });
    assert.equal(report.timing.correction, 'NOT_IMPLEMENTED');
    assert.equal(report.measurement.eligibility.playerLayout.state, 'NOT_IMPLEMENTED');
});

test('each stop point is distinguishable', () => {
    const unattached = createDiagnostics({ now: () => 0, enabled: true });
    assert.equal(unattached.exportReport().stopPoint, 'RUNTIME_NOT_STARTED');
    assert.equal(session({ start: false }).report().stopPoint, 'RUNTIME_NOT_STARTED');

    const lost = session({ href: HOME });
    lost.browser.window.location.href = A; // navigation without any event
    assert.equal(lost.report().stopPoint, 'NAVIGATION_EVENT_MISSED');

    const cases = [
        [{ href: HOME }, 'PAGE_NOT_WATCH@other-path'],
        [{ href: 'https://www.youtube.com/live/AAAAAAAAAAA' }, 'PAGE_UNKNOWN@live-path-unconfirmed'],
        [{ root: null }, 'SELECTOR_NOT_MATCHED@watchRoot'],
        [{ rootOptions: { omit: ['ytd-watch-metadata'] } }, 'SELECTOR_NOT_MATCHED@details'],
        [{ root: watchRoot('BBBBBBBBBBB') }, 'TARGET_MISMATCH'],
        [{ prepare: (_, root) => { root.attributes = {}; } }, 'TARGET_UNKNOWN'],
        [{ prepare: (_, root) => { root.querySelector('video').rect = null; } }, 'GEOMETRY_UNAVAILABLE@video:NOT_RENDERED'],
        [{ prepare: (_, root) => { root.querySelector('iframe').parentNode.rect = [Number.NaN, 0, 1, 1]; } },
            'GEOMETRY_UNAVAILABLE@nativeChat:INVALID'],
        [{ runtimeOptions: { narrowMaxWidthPx: 300 } }, 'VIEWPORT_WIDE'],
        [{ navigation: false }, 'NAVIGATION_API_UNAVAILABLE']
    ];
    for (const [options, expected] of cases) assert.equal(codes(session(options).report())[0], expected);
});

test('a navigation noticed only through another event counts as missed', () => {
    const { browser, report } = session();
    browser.window.location.href = B;
    browser.window.emit('resize');
    assert.equal(report().navigation.missed, 1);
    assert.equal(report().stopPoint, 'NAVIGATION_EVENT_MISSED');
});

test('SPA navigation, generations and stale callbacks are recorded', () => {
    const { browser, root, report } = session();
    const [staleObserver] = browser.observers.mutation;
    browser.navigate(HOME);
    browser.navigate(B);
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    staleObserver.callback([]);
    browser.runFrame();
    const result = report();
    assert.equal(result.navigation.result, 'RECEIVED');
    assert.equal(result.navigation.navigations, 2);
    assert.equal(result.events.currententrychange, 2);
    assert.equal(result.staleCallbacks, 1);
    assert.deepEqual(result.history.contexts.entries.map(({ cause, page, generation }) => [cause, page, generation]), [
        ['start', 'WATCH', 1], ['currententrychange', 'NOT_WATCH', 2], ['currententrychange', 'WATCH', 3]
    ]);
    assert.equal(result.measurement.targetBinding, 'MATCH');
});

test('frame replacement, removal and pending measurement are recorded', () => {
    const { browser, root, report } = session();
    const swap = (added) => {
        const removed = root.querySelectorAll('ytd-live-chat-frame');
        removed.forEach((frame) => frame.detach());
        added.forEach((frame) => root.append(frame));
        assert.equal(report().measurementState, 'STALE');
        browser.mutate(root, { added, removed });
        browser.runFrame();
    };
    swap([chatFrame()]);
    swap([]);
    swap([chatFrame()]);
    assert.deepEqual(report().frames, { appeared: 1, disappeared: 1, replaced: 1, iframeChanged: 0 });
    browser.navigate(B);
    assert.equal(report().measurementState, 'PENDING');
    assert.equal(codes(report())[0], 'NOT_MEASURED@PENDING');
});

test('playlist request, presence and placement are separate facts', () => {
    const at = (href, rect) => session({
        href,
        rootOptions: { playlist: Boolean(rect) },
        prepare: (_, root) => { if (rect) root.querySelector('ytd-playlist-panel-renderer').rect = rect; }
    }).report();
    const absent = at(A);
    assert.equal(absent.measurement.playlistRequested, false);
    assert.equal(absent.measurement.elements.playlist.status, 'MISSING');
    assert.equal(absent.measurement.placement.playlist, 'UNKNOWN');
    const list = `${A}&list=PL1`;
    assert.equal(at(list, [500, 0, 412, 300]).measurement.placement.playlist, 'BELOW_PLAYER');
    assert.equal(at(list, [56, 412, 300, 300]).measurement.placement.playlist, 'BESIDE_PLAYER');
    assert.equal(codes(at(list))[0], 'SELECTOR_NOT_MATCHED@playlist');
});

test('identical sessions export identical text with a fixed shape', () => {
    const run = () => {
        const { browser, diagnostics } = session();
        browser.window.emit('resize');
        browser.runFrame();
        return diagnostics.exportText();
    };
    assert.equal(run(), run());
    const report = JSON.parse(run());
    assert.equal(report.schema, 'ynv-diagnostics/1');
    assert.deepEqual(Object.keys(report), [
        'schema', 'enabled', 'stopPoint', 'findings', 'runtime', 'navigation', 'listeners', 'events',
        'staleCallbacks', 'measurementState', 'staleField', 'measurement', 'policy', 'correction', 'columnCorrection', 'chatCorrection', 'mutation', 'frames',
        'timing', 'failures', 'history'
    ]);
    assert.deepEqual(Object.keys(report.events), [...EVENTS]);
    // Every listener the lifecycle registers is one the collector can count.
    assert.ok(Object.keys(report.listeners).every((name) => EVENTS.includes(name)));
    assert.equal(report.timing.measureCount, 2);
    assert.ok(report.timing.contextToReady > 0);
});

test('exporting does not measure, schedule or alter lifecycle state', () => {
    const { browser, runtime, root, report } = session();
    root.getBoundingClientRect = () => { throw new Error('must not re-measure'); };
    const before = runtime.getStatus();
    report();
    assert.deepEqual(runtime.getStatus(), before);
    assert.equal(browser.frames.size, 0);
});

test('history is bounded and repeated situations share an entry', () => {
    const { browser, report } = session({ limit: 3 });
    for (let i = 0; i < 50; i += 1) {
        browser.window.scrollY = i;
        browser.window.visualViewport.emit('scroll');
        browser.runFrame();
    }
    let { measurements, contexts } = report().history;
    assert.equal(measurements.entries.length, 1);
    assert.equal(measurements.entries[0].samples, 51);
    assert.equal(measurements.entries[0].scroll.y, 49, 'latest sample wins');
    for (let i = 0; i < 10; i += 1) {
        browser.navigate(i % 2 ? A : B);
        browser.runFrame();
    }
    ({ measurements, contexts } = report().history);
    assert.equal(measurements.entries.length, 3);
    assert.equal(measurements.dropped, 8);
    assert.equal(contexts.entries.length, 3);
    assert.equal(contexts.dropped, 8);
    assert.equal(session({ limit: 1e9 }).report().history.limit, 100);
    assert.equal(session({ limit: Number.NaN }).report().history.limit, 20);
});

test('identifiers, page text and raw error messages never reach the export', () => {
    const secrets = ['SECRETVIDEO', 'SECRETLIST', 'SECRETDOMID', 'SECRETMESSAGE', 'SECRETNAME', 'SECRETTEXT', 'https:', 'youtube.com'];
    const boom = () => { throw Object.assign(new Error('SECRETMESSAGE https://x'), { name: 'SECRETNAME' }); };
    const { browser, runtime, root, diagnostics } = session({
        href: 'https://www.youtube.com/watch?v=SECRETVIDEO&list=SECRETLIST&t=1',
        root: watchRoot('SECRETDOMID', { playlist: true }),
        prepare: ({ document, window }, element) => {
            document.title = 'SECRETTEXT';
            element.textContent = 'SECRETTEXT';
            element.querySelector('ytd-watch-metadata').getBoundingClientRect = boom;
            Object.defineProperty(window, 'scrollX', { get: boom });
        }
    });
    root.attributes['video-id'] = 'SECRETVIDEO';
    browser.window.emit('resize');
    browser.runFrame();
    root.querySelectorAll = boom;
    browser.window.emit('resize');
    assert.throws(() => browser.runFrame(), /SECRETMESSAGE/, 'failures still surface');
    assert.equal(runtime.getCurrent(), null);
    const text = diagnostics.exportText();
    for (const secret of secrets) assert.ok(!text.includes(secret), secret);
    const report = JSON.parse(text);
    assert.deepEqual(report.failures, { OtherError: 1 });
    const measured = report.history.measurements.entries.at(-1);
    assert.deepEqual(measured.scroll, { status: 'ERROR', errorType: 'OtherError' });
    assert.equal(measured.elements.details.errorType, 'OtherError');
});

test('evaluator messages are cut from capability and eligibility reasons', () => {
    const { runtime, report } = session();
    const current = runtime.getCurrent();
    const broken = { state: 'UNKNOWN', reason: 'evaluation-error:SECRET\nMESSAGE' };
    const blocked = { state: 'BLOCKED', reason: 'capability:evaluation-error:SECRET\nMESSAGE' };
    const diagnostics = createDiagnostics({ now: () => 0, enabled: true });
    diagnostics.attach({
        getStatus: runtime.getStatus,
        getCurrent: () => ({ ...current, capabilities: { x: broken }, eligibility: { x: blocked } })
    });
    const { measurement } = diagnostics.exportReport();
    assert.equal(measurement.capabilities.x.reason, 'evaluation-error');
    assert.equal(measurement.eligibility.x.reason, 'capability:evaluation-error');
    assert.equal(report().measurement.capabilities.playerLayout.reason, 'geometry-available');
});

test('disabled diagnostics collect nothing and do not change lifecycle results', () => {
    const run = (enabled) => {
        const { browser, runtime, diagnostics } = session({ enabled, runtimeOptions: { trace: false } });
        browser.navigate(B);
        browser.navigate(A);
        browser.window.emit('resize');
        browser.runFrame();
        return {
            diagnostics,
            state: [runtime.getStatus(), runtime.getCurrent(), browser.listenerCount(), browser.allFrames.length]
        };
    };
    const off = run(false);
    assert.equal(off.diagnostics.probe, null);
    assert.equal(off.diagnostics.exportText(), '{"schema":"ynv-diagnostics/1","enabled":false}');
    assert.equal('trace' in off.state[1].snapshot, false);
    assert.equal('candidates' in off.state[1].snapshot.elements.player, false);
    assert.deepEqual(off.state, run(true).state);
});

test('suspended and stopped runtimes are reported as such', () => {
    const { browser, runtime, report } = session();
    browser.window.emit('pagehide');
    assert.equal(report().stopPoint, 'RUNTIME_SUSPENDED');
    browser.window.emit('pageshow');
    browser.runFrame();
    assert.equal(report().stopPoint, 'THRESHOLD_UNDECIDED');
    runtime.destroy();
    assert.equal(report().stopPoint, 'RUNTIME_STOPPED');
});
