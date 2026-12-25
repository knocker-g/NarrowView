// Runs the diagnostic build's runtime scripts against the synthetic browser.
// The shapes marked "device" are values measured on a real device with D2; the
// behavior around them is still simulated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { computeFitCandidate, computeOutside } = require('../src/video-content.js');
const { analyzeOverflow } = require('../src/overflow-analysis.js');
const { LIMIT, KINDS, exportCompact } = require('../src/compact-export.js');
const { FakeElement, watchRoot, chatFrame, createBrowser, createRuntime } = require('./fixtures/fake-browser.js');

const repository = path.join(__dirname, '..');
const scripts = JSON.parse(fs.readFileSync(path.join(repository, 'diagnostic/manifest.json'), 'utf8'))
    .content_scripts[1].js.map((file) => [file, fs.readFileSync(path.join(repository, file), 'utf8')]);
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';
const ENVELOPE = { build: 'D3-0123456789', boot: 'STARTED' };

function session({ href = A, rootOptions } = {}) {
    const root = watchRoot('AAAAAAAAAAA', rootOptions);
    const browser = createBrowser({ href, root });
    const { window, document } = browser;
    const node = (selector) => root.querySelector(selector);
    const [player, video, chat, iframe, details] =
        ['#movie_player', 'video', 'ytd-live-chat-frame', 'iframe', 'ytd-watch-metadata'].map(node);
    Object.assign(video, { videoWidth: 854, videoHeight: 480 });
    let clock = 0;
    window.performance = { now: () => (clock += 1) };
    const seen = { diagnostics: null, controls: null, boot: [] };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(diagnostics, controls) { Object.assign(seen, { diagnostics, controls }); },
        setBoot: (state) => seen.boot.push(state),
        refresh() {}
    };
    const context = vm.createContext({ window, URL, structuredClone });
    scripts.forEach(([file, code]) => vm.runInContext(code, context, { filename: file }));
    assert.deepEqual(seen.boot, ['STARTED']);
    browser.runFrame();
    const report = () => JSON.parse(seen.diagnostics.exportText());
    const api = {
        ...browser, browser, root, player, video, chat, iframe, details, ...seen, report,
        runtime: window.YouTubeNarrowViewRuntime,
        measure() { window.emit('resize'); browser.runFrame(); },
        // Fires the delayed sample and its measurement.
        later() { const count = browser.runTimers(); browser.runFrame(); return count; },
        sampling: () => report().history.sampling,
        keys: () => report().history.keyEvents,
        compact: (kind) => {
            const text = seen.diagnostics.exportCompact(kind, ENVELOPE);
            assert.ok(text.length <= LIMIT, `${kind}: ${text.length}`);
            return JSON.parse(text);
        },
        landscape() {
            Object.assign(window, { innerWidth: 923.4, innerHeight: 411.4 });
            Object.assign(document, { clientWidth: 923.4, clientHeight: 411.4 });
            Object.assign(window.visualViewport, { width: 923.4, height: 411.4 });
            Object.assign(window.screen, { width: 923, height: 412 });
            window.screen.orientation.type = 'landscape-primary';
        },
        // device: fullscreen with the chat open
        deviceFullscreen() {
            api.landscape();
            document.fullscreenElement = document;
            player.place([0, 0, 521.4, 411.4]);
            video.place([0, 96, 732, 412]);
            [chat, iframe].forEach((element) => element.place([24, 626.1, 402, 596]));
            details.place(null);
            document.topmost = iframe;
            browser.emitDocument('fullscreenchange');
            browser.runFrame();
        },
        // device: chat closed, the picture keeps its size
        deviceChatClosed() {
            player.place([0, 0, 923.4, 411.4]);
            [chat, iframe].forEach((element) => element.place([24, 923.4, 402, 596]));
            api.measure();
        }
    };
    return api;
}

// --- picture and player ---

test('device: the fit candidate uses the player as it is, without subtracting the chat', () => {
    const context = session();
    context.deviceFullscreen();
    const { measurement, findings } = context.report();
    assert.equal(measurement.fullscreen.state, 'DOCUMENT');
    assert.equal(measurement.chatOverlap.videoContent.ratio, 0.26);
    assert.deepEqual(measurement.chatOverlap.videoBox.rect, [24, 626.1, 201.9, 388]);
    assert.equal(measurement.chatOverlap.topmost, 'CHAT');
    assert.deepEqual(measurement.fit.candidate, [59.2, 0, 521.4, 293.1]);
    assert.equal(measurement.fit.candidateOverlap, 'SEPARATE');
    assert.equal(measurement.fit.outsidePlayer[1], 306.6);
    // Details are not rendered here, which must not hide the player diagnosis.
    assert.equal(measurement.elements.details.status, 'NOT_RENDERED');
    assert.ok(!findings.some(({ at }) => at?.startsWith('details')), JSON.stringify(findings));
    assert.equal(context.report().stopPoint, 'THRESHOLD_UNDECIDED');
});

test('outside fullscreen, unrendered details are still reported', () => {
    const context = session();
    context.details.place(null);
    context.measure();
    assert.ok(context.report().findings.some(({ at }) => at === 'details:NOT_RENDERED'));
});

test('no fit is guessed without a player or an intrinsic size', () => {
    const player = { top: 0, left: 0, width: 100, height: 100 };
    assert.equal(computeFitCandidate(null, { intrinsicWidth: 16, intrinsicHeight: 9 }), null);
    assert.equal(computeFitCandidate(player, { intrinsicWidth: 0, intrinsicHeight: 9 }), null);
    assert.equal(computeFitCandidate({ ...player, width: 0 }, { intrinsicWidth: 16, intrinsicHeight: 9 }), null);
    assert.equal(computeFitCandidate(player), null);
    assert.equal(computeOutside(null, player), null);
    assert.deepEqual(computeOutside({ top: -5, left: 10, width: 100, height: 100 }, player), [5, 10, 0, 0]);
});

// --- delayed and manual samples ---

test('each transition gets exactly one delayed sample, kept apart from the first', () => {
    const context = session();
    assert.equal(context.timers.size, 0, 'nothing is scheduled without a transition');
    context.deviceFullscreen();
    assert.equal(context.timers.size, 1);
    assert.equal([...context.timers.values()][0].delay, 700);
    context.video.place([0, 0, 521.4, 293]); // the animation ended without an event
    assert.equal(context.later(), 1);
    const enter = context.keys().entries.at(-1);
    assert.deepEqual(enter.first.videoBox, [0, 96, 732, 412]);
    assert.deepEqual(enter.delayed.geometry.videoBox, [0, 0, 521.4, 293]);
    assert.deepEqual(enter.delayed.moved, ['videoBox']);
    assert.ok(enter.delayed.after > 0);
    assert.equal(context.timers.size, 0, 'a delayed sample never schedules another');
    assert.equal(context.sampling().taken, 1);

    context.deviceChatClosed();
    assert.equal(context.keys().entries.at(-1).kinds.join(), 'CHAT_CLOSED');
    assert.equal(context.keys().entries.at(-1).delayed, undefined);
    assert.equal(context.later(), 1);
    assert.ok(context.keys().entries.at(-1).delayed);
    assert.equal(context.compact('fullscreen').observed.delayedWhileOpen, 'OBSERVED');
});

test('events during a transition share one reservation', () => {
    const context = session();
    context.deviceFullscreen();
    for (let left = 90; left > 0; left -= 10) {
        context.video.place([0, left, 732, 412]);
        context.measure();
        assert.equal(context.timers.size, 1);
    }
    const { scheduled, rearmed } = context.sampling();
    assert.deepEqual([scheduled, rearmed], [1, 9]);
    context.measure(); // nothing moved
    assert.equal(context.sampling().rearmed, 9);
    context.deviceChatClosed(); // a new transition replaces the reservation
    assert.deepEqual([context.timers.size, context.sampling().expired], [1, 1]);
});

test('a reservation expires with its target, its frame and the runtime', () => {
    const byNavigation = session();
    byNavigation.deviceFullscreen();
    const [{ callback }] = byNavigation.timers.values();
    byNavigation.navigate(B);
    assert.equal(byNavigation.timers.size, 0);
    byNavigation.runFrame();
    const { measureCount } = byNavigation.report().timing;
    callback(); // a callback that was already on its way
    byNavigation.runFrame();
    assert.equal(byNavigation.report().timing.measureCount, measureCount);
    assert.equal(byNavigation.sampling().expired, 1);

    const byFrame = session();
    byFrame.deviceFullscreen();
    byFrame.chat.detach();
    byFrame.root.append(chatFrame()); // no event reached us yet
    byFrame.later();
    assert.deepEqual([byFrame.sampling().taken, byFrame.sampling().expired], [0, 1]);

    for (const end of [(c) => c.runtime.destroy(), (c) => c.window.emit('pagehide')]) {
        const context = session();
        context.deviceFullscreen();
        end(context);
        assert.equal(context.timers.size, 0);
        assert.equal(context.sampling().pending, false);
    }
});

test('a manual update really measures again', () => {
    const context = session();
    context.video.place([60, 10, 300, 200]);
    const before = context.report();
    assert.deepEqual(before.measurement.elements.video.rect, [56, 0, 412, 232]);
    assert.equal(context.controls.measure(), true);
    context.runFrame();
    const after = context.report();
    assert.deepEqual(after.measurement.elements.video.rect, [60, 10, 300, 200]);
    assert.equal(after.timing.measureCount, before.timing.measureCount + 1);
    assert.equal(after.events['manual-refresh'], 1);
    assert.equal(context.diagnostics.getLatestSource(), 'MANUAL');
    context.measure();
    assert.equal(context.diagnostics.getLatestSource(), 'EVENT');
});

test('a manual update on another page says that nothing can be measured', () => {
    const context = session({ href: 'https://www.youtube.com/' });
    assert.equal(context.controls.measure(), false);
    assert.equal(context.frames.size, 0);
});

test('restoration compares states with the same chat and orientation', () => {
    const context = session();
    context.landscape();
    const normal = () => {
        context.player.place([56, 0, 900, 356]);
        context.video.place([56, 0, 900, 356]);
        context.details.place([420, 0, 900, 180]);
        [context.chat, context.iframe].forEach((element) => element.place([620, 0, 400, 500]));
    };
    normal();
    context.measure();
    context.deviceFullscreen();
    context.document.fullscreenElement = null;
    normal();
    context.iframe.place(null); // the chat comes back closed, then opens
    context.browser.emitDocument('fullscreenchange');
    context.runFrame();
    assert.equal(context.keys().restorations[0].result, 'NOT_COMPARABLE');
    context.iframe.place([620, 0, 400, 500]);
    context.measure();
    assert.equal(context.keys().restorations[0].result, 'RESTORED');
});

// --- horizontal overflow ---

const box = (label, parent, left, width, overrides = {}) => ({
    label, parent, rect: [0, left, width, 100], clientWidth: width, scrollWidth: width,
    margin: [0, 0, 0, 0], padding: [0, 0, 0, 0], boxSizing: 'border-box', minWidth: 'auto', width: `${width}px`,
    position: 'static', transform: 'none', overflowX: 'visible', ...overrides
});
const analyze = (boxes, scrollWidth = 435) =>
    analyzeOverflow({ status: 'MEASURED', boxes, clientWidth: 411, scrollWidth, truncated: false });

test('device: the outermost box that leaves the document is the candidate', () => {
    const result = analyze([
        box('html', null, 0, 411),
        box('ytd-watch-flexy', 0, 0, 411, { scrollWidth: 435 }),
        box('div#primary', 1, 0, 435, { minWidth: '435px' }),
        box('ytd-watch-metadata', 2, 0, 435),
        box('div#columns', 1, -7.6, 426.7, { margin: [0, 0, 0, -7.6] })
    ]);
    assert.deepEqual([result.documentExcess, result.result, result.first], [24, 'CANDIDATE_FOUND', 2]);
    const [first, second] = result.candidates;
    assert.deepEqual(first.evidence, ['MIN_WIDTH_EXCEEDS_PARENT', 'WIDER_THAN_PARENT']);
    assert.deepEqual([first.cause, first.explainsDocument], ['UNCONFIRMED', true]);
    assert.ok(second.evidence.includes('NEGATIVE_MARGIN'));
    // The nested metadata has the same excess and is not counted again.
    assert.deepEqual(result.candidates.map((candidate) => candidate.box), [2, 4]);
});

test('an overflow that no box explains is not blamed on one', () => {
    assert.equal(analyze([box('html', null, 0, 411)]).result, 'NOT_FOUND_IN_SCOPE');
    const partial = analyze([box('html', null, 0, 411), box('div#below', 0, -7.6, 426.7)]);
    assert.equal(partial.result, 'PARTIAL');
    assert.equal(partial.candidates[0].explainsDocument, false);
    assert.equal(analyze([box('html', null, 0, 411)], 411).result, 'NO_DOCUMENT_OVERFLOW');
    assert.equal(analyzeOverflow({ status: 'ERROR', boxes: [] }).result, 'UNKNOWN');
});

test('clipped and fixed boxes do not extend the document', () => {
    assert.deepEqual(analyze([
        box('html', null, 0, 411),
        box('div#contents', 0, 0, 411, { overflowX: 'hidden' }),
        box('div#items', 1, 0, 900),
        box('div#masthead', 0, 0, 435, { position: 'fixed' })
    ]).candidates, []);
});

test('boxes are read for related containers only, and labelled without page data', () => {
    const context = session();
    context.document.scrollWidth = 435;
    context.document.clientWidth = 411;
    context.details.place([300, 0, 435, 180]);
    context.details.append(new FakeElement('SECRET-tag', { id: 'SECRET', rect: [300, 0, 435, 20] }));
    for (let i = 0; i < 200; i += 1) context.details.append(new FakeElement('div', { rect: [300, 0, 435, 20] }));
    context.details.append(new FakeElement('div', { id: 'inside', rect: [300, 0, 100, 20] }));
    context.controls.measure();
    context.runFrame();
    const slot = context.report().history.overflow.slots.at(-1);
    assert.equal(slot.source, 'MANUAL');
    assert.ok(slot.boxes.length <= 40);
    const labels = slot.boxes.map(({ label }) => label);
    assert.ok(labels.includes('ytd-watch-flexy') && labels.includes('ytd-watch-metadata'), labels.join());
    assert.ok(labels.includes('other#OTHER_ID'), labels.join());
    assert.ok(!context.diagnostics.exportText().includes('SECRET'));
    assert.equal(slot.boxes[slot.analysis.first].label, 'ytd-watch-metadata');
    assert.equal(slot.analysis.result, 'CANDIDATE_FOUND');
});

test('a reading taken before the layout settled is replaced', () => {
    const context = session();
    Object.assign(context.document, { clientWidth: 411, scrollWidth: 435 });
    context.measure();
    const { slots } = context.report().history.overflow;
    assert.deepEqual([slots.length, slots[0].clientWidth, slots[0].scrollWidth], [1, 411, 435]);
});

test('overflow is not read in fullscreen', () => {
    const context = session();
    const { t } = context.report().history.overflow.slots.at(-1);
    context.deviceFullscreen();
    context.later();
    assert.deepEqual(context.report().history.overflow.slots.map((slot) => slot.t), [t]);
});

// --- input diagnosis ---

function typeInChat(context, { height = 500, scroll = 200 } = {}) {
    context.document.activeElement = context.iframe;
    context.window.visualViewport.height = height;
    context.window.scrollY = scroll;
    [context.chat, context.iframe].forEach((element) => element.place([420 - scroll, 0, 412, 500]));
    context.window.visualViewport.emit('resize');
    context.runFrame();
}

function closeKeyboard(context) {
    context.window.visualViewport.height = 900;
    context.window.scrollY = 0;
    [context.chat, context.iframe].forEach((element) => element.place([420, 0, 412, 500]));
    context.window.visualViewport.emit('resize');
    context.runFrame();
}

function startInput(context) {
    context.diagnostics.startInput();
    context.controls.measure();
    context.runFrame();
}

test('input phases are recorded from start to recovery', () => {
    const context = session();
    startInput(context);
    let { input } = context.report().history;
    assert.equal(input.state, 'RECORDING');
    assert.equal(input.viewportShrink, 'NOT_OBSERVED');
    typeInChat(context);
    typeInChat(context, { height: 480 });
    closeKeyboard(context);
    context.diagnostics.stopInput();
    ({ input } = context.report().history);
    const [cycle] = input.cycles;
    assert.equal(input.state, 'STOPPED');
    assert.equal(cycle.inferred, 'LIKELY_KEYBOARD');
    assert.equal(cycle.shrinkStart.visual[1], 500);
    assert.equal(cycle.shrunk.visual[1], 480);
    assert.equal(cycle.shrunk.chatBottomGap, -240);
    assert.deepEqual(cycle.shrunk.scroll, [0, 200]);
    assert.equal(cycle.shrunk.chatFocused, true);
    assert.equal(cycle.restored.visual[1], 900);
    assert.equal(input.focusSeen, true);
    const compact = context.compact('input');
    assert.equal(compact.status, 'OBSERVED');
    assert.deepEqual(compact.cycles[0].restored.visual, [412, 900]);
});

test('a small shrink or a zoom is not called a keyboard', () => {
    const small = session();
    startInput(small);
    typeInChat(small, { height: 840 });
    assert.equal(small.report().history.input.cycles[0].inferred, 'POSSIBLY_BROWSER_UI');
    const zoomed = session();
    startInput(zoomed);
    Object.assign(zoomed.window.visualViewport, { width: 206, scale: 2 });
    typeInChat(zoomed, { height: 250 });
    assert.equal(zoomed.report().history.input.cycles[0].inferred, 'AMBIGUOUS');
});

test('nothing observed is stated, and other videos or rotations end the recording', () => {
    const idle = session();
    assert.equal(idle.compact('input').status, 'NOT_OBSERVED');
    startInput(idle);
    assert.equal(idle.compact('input').status, 'NOT_OBSERVED');
    idle.navigate(B);
    idle.root.attributes['video-id'] = 'BBBBBBBBBBB';
    idle.runFrame();
    assert.equal(idle.report().history.input.state, 'ABORTED_TARGET_CHANGED');
    const rotated = session();
    startInput(rotated);
    rotated.landscape();
    rotated.measure();
    assert.equal(rotated.report().history.input.state, 'ABORTED_ROTATED');
});

test('page scrolling is followed only while recording', () => {
    const context = session();
    const scroll = (target) => { context.emitDocument('scroll', target); return context.frames.size; };
    assert.equal(scroll(context.document), 0);
    startInput(context);
    assert.equal(scroll(context.details), 0, 'inner scrollers are ignored');
    assert.equal(scroll(context.document), 1);
    context.runFrame();
    context.diagnostics.stopInput();
    assert.equal(scroll(context.document), 0);
});

test('frame replacement during input is counted and many cycles stay bounded', () => {
    const context = session();
    startInput(context);
    typeInChat(context, { height: 450 });
    for (let i = 0; i < 10; i += 1) {
        closeKeyboard(context);
        typeInChat(context, { height: 860 });
    }
    context.chat.detach();
    context.root.append(chatFrame());
    context.measure();
    const { input } = context.report().history;
    assert.equal(input.cycles.length, 4);
    assert.equal(input.dropped, 7);
    assert.equal(input.frameChanges, 1);
    assert.equal(input.cycles[0].inferred, 'LIKELY_KEYBOARD', 'the real keyboard cycle is kept');
});

// --- playlist ---

test('playlist absence, place and collapsing are recorded', () => {
    const absent = session();
    assert.equal(absent.compact('playlist').status, 'NOT_OBSERVED');
    assert.equal(absent.compact('playlist').entries[0].state, 'ABSENT');

    const context = session({ href: `${A}&list=PLSECRET`, rootOptions: { playlist: true } });
    const panel = context.root.querySelector('ytd-playlist-panel-renderer');
    panel.place([300, 0, 412, 360]);
    context.measure();
    panel.attributes.collapsed = '';
    panel.place([300, 0, 412, 48]);
    context.measure();
    const { status, requestedByUrl, entries } = context.compact('playlist');
    assert.deepEqual([status, requestedByUrl], ['OBSERVED', true]);
    assert.deepEqual(entries.slice(-2).map(({ state, rect }) => [state, rect[3]]), [['SHOWN', 360], ['COLLAPSED', 48]]);
    assert.deepEqual([entries.at(-1).toPlayer, entries.at(-1).toChat, entries.at(-1).widthShare], ['BELOW', 'ABOVE', 100]);
    panel.place([56, 420, 300, 400]);
    delete panel.attributes.collapsed;
    context.measure();
    assert.equal(context.compact('playlist').entries.at(-1).toPlayer, 'RIGHT');
    for (let i = 0; i < 40; i += 1) {
        panel.place(i % 2 ? [300, 0, 412, 360] : null);
        context.measure();
    }
    assert.equal(context.report().history.playlist.entries.length, 12);
    assert.ok(context.compact('playlist').dropped > 0);
});

// --- compact exports ---

function busySession() {
    const context = session({ href: `${A}&list=PLSECRET`, rootOptions: { playlist: true } });
    const panel = context.root.querySelector('ytd-playlist-panel-renderer');
    context.details.append(new FakeElement('div', { id: 'SECRET', rect: [300, -1234.5, 4321.5, 180] }));
    startInput(context);
    for (let i = 0; i < 60; i += 1) {
        closeKeyboard(context);
        panel.place(i % 2 ? [300.3, 0.7, 411.4, 360.9] : null);
        typeInChat(context, { height: 400 + (i % 7) });
        context.controls.measure();
        context.runFrame();
    }
    for (let i = 0; i < 25; i += 1) {
        context.deviceFullscreen();
        for (let j = 0; j < 6; j += 1) {
            context.deviceChatClosed();
            context.later();
            context.deviceFullscreen();
            context.video.place([0, 96.3 + j, 732.7, 411.9]);
            context.later();
            context.video.place([1, 95.3 + j, 731.7, 410.9]);
            context.measure();
        }
        if (i === 24) break;
        context.document.fullscreenElement = null;
        context.details.place([300, i, 435 + i, 180]);
        context.emitDocument('fullscreenchange');
        context.runFrame();
        context.later();
    }
    return context;
}

test('every compact export stays small, parses and says what it left out', () => {
    const context = busySession();
    assert.ok(context.diagnostics.exportText().length > 60000, 'the detailed export is large');
    for (const kind of KINDS) {
        const text = context.diagnostics.exportCompact(kind, ENVELOPE);
        const value = context.compact(kind);
        assert.deepEqual([value.schema, value.kind, value.build], ['ynv-compact/1', kind, ENVELOPE.build]);
        assert.equal(value.capacityExceeded, Object.keys(value.omitted).length > 0);
        for (const secret of ['SECRET', 'AAAAAAAAAAA', 'https:', 'youtube.com']) {
            assert.ok(!text.includes(secret), `${kind}: ${secret}`);
        }
    }
    const { entries, omitted, observed } = context.compact('fullscreen');
    assert.ok(Object.keys(omitted).length > 0);
    assert.ok(entries.length >= 4, `kept ${entries.length}`);
    assert.equal(observed.chatReopened, 'OBSERVED');
});

test('items are dropped until any limit is met, and never cut', () => {
    const report = busySession().report();
    for (const kind of KINDS) {
        for (const limit of [200, 500, 1000, 2000, 4000, 8000]) {
            const text = exportCompact(report, kind, ENVELOPE, limit);
            assert.ok(text.length <= limit, `${kind} ${limit}: ${text.length}`);
            assert.equal(JSON.parse(text).kind, kind);
        }
    }
});

test('unobserved items are named, and a stopped or empty runtime still exports', () => {
    const context = session();
    const { observed, status, entries } = context.compact('fullscreen');
    assert.deepEqual([status, entries.length], ['NOT_OBSERVED', 0]);
    assert.ok(Object.values(observed).every((value) => value === 'NOT_OBSERVED'));
    assert.equal(context.compact('summary').input.state, 'NOT_STARTED');
    context.runtime.destroy();
    for (const kind of KINDS) context.compact(kind);
    assert.equal(context.compact('summary').current, 'NOT_OBSERVED');
    assert.equal(JSON.parse(exportCompact({ enabled: false }, 'summary')).status, 'DISABLED');
});

test('device: the fullscreen export holds the values needed for the correction', () => {
    const context = session();
    context.deviceFullscreen();
    context.later();
    context.deviceChatClosed();
    context.later();
    const { entries, capacityExceeded } = context.compact('fullscreen');
    assert.equal(capacityExceeded, false);
    const [, enter, closed] = entries;
    assert.deepEqual(enter.first.player, [0, 0, 521.4, 411.4]);
    assert.deepEqual(enter.first.overlap, ['INTERSECTING', 0.26, 'CHAT']);
    assert.deepEqual(enter.first.fitInPlayer, [59.2, 0, 521.4, 293.1]);
    assert.equal(enter.delayed, 'SAME_AS_FIRST');
    assert.deepEqual(closed.first.player, [0, 0, 923.4, 411.4]);
    assert.equal(closed.first.chat, 'OFFSCREEN');
});

// --- isolation ---

test('without diagnostics there is no timer, no extra observation and no extra reading', () => {
    const browser = createBrowser({ href: A, root: watchRoot('AAAAAAAAAAA', { playlist: true }) });
    browser.window.getComputedStyle = () => { throw new Error('style read'); };
    const runtime = createRuntime(browser);
    runtime.start();
    browser.runFrame();
    browser.window.emit('resize');
    browser.runFrame();
    assert.equal(browser.timers.size, 0);
    assert.equal(runtime.getCurrent().snapshot.trace, undefined);
    assert.ok([...browser.observers.mutation].every(({ targets }) =>
        [...targets.values()].every(({ attributeFilter }) => !attributeFilter?.includes('collapsed'))));
});
