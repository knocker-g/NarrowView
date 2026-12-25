const test = require('node:test');
const assert = require('node:assert/strict');
const { computeVideoContent, computeOverlap } = require('../src/video-content.js');
const { createDiagnostics } = require('../src/diagnostics.js');
const { watchRoot, createBrowser, createRuntime } = require('./fixtures/fake-browser.js');

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';

// --- pure geometry ---

const BOX = { top: 0, left: 0, width: 800, height: 400 };
const video = (overrides) => ({
    status: 'MEASURED', intrinsicWidth: 1600, intrinsicHeight: 900, clientWidth: 800, clientHeight: 400,
    objectFit: 'contain', objectPosition: '50% 50%', decorated: false, transformed: false, ...overrides
});
const content = (overrides, box = BOX) => {
    const { status, reason, rect } = computeVideoContent(box, video(overrides));
    return status === 'MEASURED'
        ? [rect.left, rect.top, rect.width, rect.height].map((value) => Math.round(value * 10) / 10) : reason;
};

test('the picture area follows object-fit and object-position', () => {
    assert.deepEqual(content(), [44.4, 0, 711.1, 400]);
    assert.deepEqual(content({ objectPosition: '0% 0%' }), [0, 0, 711.1, 400]);
    assert.deepEqual(content({ objectPosition: '10px 0px' }), [10, 0, 711.1, 400]);
    assert.deepEqual(content({ objectFit: 'fill' }), [0, 0, 800, 400]);
    assert.deepEqual(content({ objectFit: 'cover' }), [0, 0, 800, 400]);
    assert.deepEqual(content({ objectFit: 'none', intrinsicWidth: 200, intrinsicHeight: 100 }), [300, 150, 200, 100]);
    assert.deepEqual(content({ objectFit: 'scale-down', intrinsicWidth: 200, intrinsicHeight: 100 }), [300, 150, 200, 100]);
});

test('an area that is not unique is UNKNOWN with a reason', () => {
    for (const [overrides, reason] of [
        [{ intrinsicWidth: 0 }, 'intrinsic-size-unavailable'],
        [{ intrinsicHeight: undefined }, 'intrinsic-size-unavailable'],
        [{ decorated: true }, 'box-decoration'],
        [{ transformed: true }, 'transformed'],
        [{ clientWidth: 400 }, 'transformed'],
        [{ objectFit: 'future-value' }, 'object-fit'],
        [{ objectPosition: 'calc(50% + 1px) 0%' }, 'object-position'],
        [{ status: 'ERROR' }, 'video-style-unavailable']
    ]) assert.equal(content(overrides), reason);
    assert.equal(content({}, null), 'video-rect-unavailable');
    assert.equal(content({}, { ...BOX, width: 0 }), 'empty-video-box');
});

test('overlap distinguishes intersecting, separate and unknown', () => {
    const target = { status: 'MEASURED', rect: BOX };
    assert.equal(computeOverlap(target, { top: 0, left: 600, width: 200, height: 400 }).ratio, 0.25);
    assert.equal(computeOverlap(target, { top: 0, left: 800, width: 200, height: 400 }).status, 'SEPARATE');
    assert.equal(computeOverlap({ status: 'UNKNOWN' }, BOX).status, 'UNKNOWN');
    assert.equal(computeOverlap(target, null).status, 'UNKNOWN');
});

// --- session ---

const NORMAL = { video: [56, 0, 412, 232], chat: [420, 0, 412, 500] };

function session({ keyLimit = 40, limit = 5, rootOptions } = {}) {
    const root = watchRoot('AAAAAAAAAAA', rootOptions);
    const browser = createBrowser({ href: A, root });
    const { window, document } = browser;
    const node = (selector) => root.querySelector(selector);
    const [player, video, chat, iframe] = ['#movie_player', 'video', 'ytd-live-chat-frame', 'iframe'].map(node);
    Object.assign(video, { videoWidth: 1920, videoHeight: 1080 });
    let clock = 0;
    const diagnostics = createDiagnostics({ now: () => (clock += 1), enabled: true, limit, keyLimit });
    const runtime = createRuntime(browser, {
        trace: true,
        probe: diagnostics.probe
    });
    diagnostics.attach(runtime);
    const measure = () => { window.emit('resize'); browser.runFrame(); };
    const place = (videoRect, chatRect) => {
        [player, video].forEach((element) => element.place(videoRect));
        [chat, iframe].forEach((element) => element?.place(chatRect));
    };
    const resizeWindow = (width, height, type) => {
        Object.assign(window, { innerWidth: width, innerHeight: height });
        Object.assign(document, { clientWidth: width, clientHeight: height });
        window.screen.orientation.type = type;
    };
    const actions = {
        rotate() { resizeWindow(900, 412, 'landscape-primary'); place([56, 0, 900, 356], [420, 0, 900, 500]); measure(); },
        enter() {
            document.fullscreenElement = document;
            place([0, 0, 900, 412], [0, 600, 300, 412]);
            browser.emitDocument('fullscreenchange');
            browser.runFrame();
        },
        closeChat() { iframe.place(null); measure(); },
        openChat() { iframe.place([0, 600, 300, 412]); measure(); },
        exit(videoRect = [56, 0, 900, 356]) {
            document.fullscreenElement = null;
            place(videoRect, [420, 0, 900, 500]);
            browser.emitDocument('fullscreenchange');
            browser.runFrame();
        }
    };
    runtime.start();
    browser.runFrame();
    return {
        browser, window, document, root, player, video, chat, iframe, runtime, measure, place, ...actions,
        report: () => diagnostics.exportReport(), text: () => diagnostics.exportText(),
        keys: () => diagnostics.exportReport().history.keyEvents
    };
}

test('fullscreen chat overlap is measured against the picture, not only the box', () => {
    const context = session();
    context.rotate();
    context.enter();
    context.document.topmost = context.iframe;
    context.measure();
    const { measurement } = context.report();
    assert.equal(measurement.fullscreen.state, 'DOCUMENT');
    assert.equal(measurement.fullscreen.containsChat, true);
    assert.equal(measurement.chatState, 'OPEN');
    assert.deepEqual(measurement.video.box, [0, 0, 900, 412]);
    assert.deepEqual(measurement.video.content.rect, [0, 83.8, 732.4, 412]);
    assert.equal(measurement.chatOverlap.videoBox.ratio, 0.333);
    assert.deepEqual(measurement.chatOverlap.videoContent, {
        status: 'INTERSECTING', rect: [0, 600, 216.2, 412], ratio: 0.295
    });
    assert.equal(measurement.chatOverlap.topmost, 'CHAT');
});

test('separate and undeterminable overlaps are reported as such', () => {
    const context = session();
    context.rotate();
    context.enter();
    context.place([0, 0, 600, 412], [0, 600, 300, 412]);
    context.measure();
    assert.equal(context.report().measurement.chatOverlap.videoContent.status, 'SEPARATE');
    context.place([0, 0, 900, 412], [0, 600, 300, 412]);
    context.video.videoWidth = 0;
    context.measure();
    const { video, chatOverlap } = context.report().measurement;
    assert.equal(video.content.reason, 'intrinsic-size-unavailable');
    assert.equal(chatOverlap.videoContent.status, 'UNKNOWN');
    assert.equal(chatOverlap.videoBox.status, 'INTERSECTING');
});

test('fullscreen elements are classified without exposing them', () => {
    const context = session();
    for (const [element, state] of [
        [context.document, 'DOCUMENT'], [context.root, 'VIDEO_CONTAINER'], [context.player, 'PLAYER'],
        [context.video, 'VIDEO'], [context.chat, 'OTHER'], [null, 'NONE']
    ]) {
        context.document.fullscreenElement = element;
        context.measure();
        assert.equal(context.report().measurement.fullscreen.state, state);
    }
});

test('chat states are told apart and hidden chat covers nothing', () => {
    const cases = {
        COLLAPSED: ({ iframe }) => iframe.place(null),
        NOT_DISPLAYED: ({ chat }) => chat.place(null),
        ABSENT: ({ chat }) => chat.detach(),
        HIDDEN: ({ chat }) => { chat.visible = false; },
        OFFSCREEN: ({ chat, iframe }) => [chat, iframe].forEach((element) => element.place([0, 900, 300, 412])),
        OUTSIDE_FULLSCREEN: ({ document, player }) => { document.fullscreenElement = player; },
        UNKNOWN: ({ chat }) => { chat.getBoundingClientRect = () => { throw new Error('x'); }; }
    };
    for (const [state, prepare] of Object.entries(cases)) {
        const context = session();
        context.rotate();
        context.enter();
        prepare(context);
        context.measure();
        const { chatState, chatOverlap } = context.report().measurement;
        assert.equal(chatState, state);
        if (!['COLLAPSED', 'UNKNOWN'].includes(state)) {
            assert.equal(chatOverlap.videoContent.status, 'NOT_APPLICABLE', state);
        }
    }
});

test('ENTER, chat close, reopen and EXIT survive a flood of resizes', () => {
    const context = session({ limit: 2 });
    const flood = () => {
        for (let i = 0; i < 60; i += 1) {
            context.window.visualViewport.height = 100 + i * 100;
            context.measure();
        }
    };
    context.rotate();
    for (const step of ['enter', 'closeChat', 'openChat', 'exit']) {
        context[step]();
        flood();
    }
    const keys = context.keys();
    assert.deepEqual(keys.entries.map(({ kinds }) => kinds.join('+')), [
        'START', 'ORIENTATION_CHANGED', 'FULLSCREEN_ENTER', 'CHAT_CLOSED', 'CHAT_REOPENED', 'FULLSCREEN_EXIT'
    ]);
    assert.ok(context.report().history.measurements.dropped > 100, 'the ordinary history did overflow');
    assert.deepEqual(keys.dropped, { important: 0, other: 0 });
    assert.equal(keys.complete, true);
    const [, , enter, closed, reopened] = keys.entries;
    assert.equal(enter.samples, 61);
    assert.equal(enter.first.visual[1], 900, 'geometry at the change is kept');
    assert.equal(enter.settled.visual[1], 6000, 'and so is the settled one');
    assert.equal(closed.settled.chat, 'COLLAPSED');
    assert.equal(reopened.settled.overlap.videoContent.status, 'INTERSECTING');
});

test('restoration after EXIT is judged in page coordinates', () => {
    const run = (finish) => {
        const context = session();
        context.rotate();
        context.enter();
        finish(context);
        return context.keys().restorations;
    };
    assert.deepEqual(run(({ exit }) => exit()), [{ exitSeq: 4, result: 'RESTORED', changed: [] }]);
    assert.equal(run((context) => {
        context.window.scrollY = 50;
        context.exit([6, 0, 900, 356]);
        context.chat.place([370, 0, 900, 500]);
        context.measure();
    })[0].result, 'RESTORED');
    assert.deepEqual(run(({ exit }) => exit([56, 0, 600, 356]))[0],
        { exitSeq: 4, result: 'DIFFERENT', changed: ['player', 'videoBox'] });
    assert.equal(run((context) => { context.chat.detach(); context.exit(); })[0].result, 'NOT_COMPARABLE');
});

test('lost or unmeasured fullscreen transitions are visible', () => {
    const context = session();
    context.browser.emitDocument('fullscreenchange');
    assert.equal(context.keys().fullscreenEvents.pending, 1);
    assert.equal(context.keys().complete, false);
    context.browser.emitDocument('fullscreenchange'); // back again before a frame ran
    context.browser.runFrame();
    assert.deepEqual(context.keys().fullscreenEvents, { coalesced: 1, pending: 0 });
    assert.equal(context.keys().complete, false);
    assert.equal(context.report().events.fullscreenchange, 2);
});

test('the key history is bounded and drops unimportant entries first', () => {
    const context = session({ keyLimit: 6 });
    context.rotate();
    context.enter();
    context.exit();
    for (let i = 0; i < 10; i += 1) {
        context.browser.navigate(i % 2 ? A : B);
        context.browser.runFrame();
    }
    let keys = context.keys();
    assert.equal(keys.entries.length, 6);
    assert.equal(keys.dropped.important, 0);
    assert.equal(keys.dropped.other, 8);
    assert.equal(keys.complete, true);
    assert.equal(keys.restorations[0].result, 'RESTORED', 'the baseline before ENTER is kept');
    for (let i = 0; i < 10; i += 1) context[i % 2 ? 'exit' : 'enter']();
    keys = context.keys();
    assert.equal(keys.entries.length, 6);
    assert.ok(keys.dropped.important > 0);
    assert.equal(keys.complete, false);
});

test('width metrics are taken together and overflow expansion is named', () => {
    const context = session();
    const page = (inner, client, scroll) => {
        context.window.innerWidth = inner;
        Object.assign(context.document, { clientWidth: client, scrollWidth: scroll });
        context.measure();
        return context.report().measurement;
    };
    const { page: metrics, layoutViewport, trace } = page(1200, 980, 1200);
    assert.deepEqual(metrics, {
        status: 'MEASURED', clientWidth: 980, clientHeight: 900, scrollWidth: 1200, scrollHeight: 5000,
        screenWidth: 412, screenHeight: 900, orientation: 'portrait-primary', innerWidth: 'EXPANDED_BY_OVERFLOW'
    });
    assert.equal(layoutViewport.width, 1200);
    assert.equal(trace.devicePixelRatio, 2);
    assert.equal(page(980, 980, 1200).page.innerWidth, 'MATCHES_CLIENT');
    assert.equal(page(995, 980, 980).page.innerWidth, 'OTHER_DIFFERENCE');
    assert.equal(page(Number.NaN, 980, 980).page.innerWidth, 'UNKNOWN');
});

test('page-controlled strings in the new fields are filtered', () => {
    const context = session();
    context.video.computed = { objectFit: 'SECRET', objectPosition: 'SECRET https://x' };
    context.window.screen.orientation.type = 'SECRET';
    context.document.fullscreenElement = Object.assign(context.root, { title: 'SECRET' });
    context.measure();
    const text = context.text();
    for (const secret of ['SECRET', 'https:', 'AAAAAAAAAAA']) assert.ok(!text.includes(secret), secret);
    assert.equal(context.report().measurement.video.objectFit, 'OTHER');
});

test('rotation is noticed even if the orientation type never changes', () => {
    const context = session();
    Object.assign(context.window.screen, { width: 900, height: 412 });
    context.measure();
    assert.deepEqual(context.keys().entries.at(-1).kinds, ['ORIENTATION_CHANGED']);
});

test('chat replacement and SPA inside fullscreen keep separate entries', () => {
    const context = session();
    context.rotate();
    context.enter();
    context.browser.navigate(B);
    context.root.attributes['video-id'] = 'BBBBBBBBBBB';
    context.browser.runFrame();
    assert.deepEqual(context.keys().entries.at(-1).kinds, ['TARGET_CHANGED']);
    assert.equal(context.keys().entries.at(-1).settled.fullscreen, 'DOCUMENT');
});
