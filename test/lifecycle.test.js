const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyPage, classifyViewport, evaluateApplicability, NARROW_MAX_WIDTH_PX } = require('../src/page-target.js');
const { watchRoot, createBrowser, createRuntime } = require('./fixtures/fake-browser.js');

const HOME = 'https://www.youtube.com/';
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';

function started(options = {}, runtimeOptions) {
    const browser = createBrowser({ href: A, root: watchRoot('AAAAAAAAAAA'), ...options });
    const runtime = createRuntime(browser, runtimeOptions);
    runtime.start();
    return { browser, runtime };
}

const assertIdle = (browser) => {
    assert.equal(browser.frames.size, 0);
    assert.equal(browser.observers.mutation.size, 0);
    assert.equal(browser.observers.resize.size, 0);
};

test('only standard www watch URLs with a video are WATCH', () => {
    for (const [href, state] of [
        [A, 'WATCH'],
        [`${A}&list=PL1&t=10s`, 'WATCH'],
        [HOME, 'NOT_WATCH'],
        ['https://www.youtube.com/shorts/AAAAAAAAAAA', 'NOT_WATCH'],
        ['https://www.youtube.com/watchlater', 'NOT_WATCH'],
        ['https://m.youtube.com/watch?v=AAAAAAAAAAA', 'NOT_WATCH'],
        ['https://www.youtube.com.example.com/watch?v=AAAAAAAAAAA', 'NOT_WATCH'],
        ['https://www.youtube.com/watch', 'UNKNOWN'],
        ['https://www.youtube.com/live/AAAAAAAAAAA', 'UNKNOWN'],
        ['not a url', 'UNKNOWN'],
        [undefined, 'UNKNOWN']
    ]) assert.equal(classifyPage(href).state, state, String(href));
});

test('target identity ignores playback time but not the playlist', () => {
    assert.equal(classifyPage(A).targetKey, classifyPage(`${A}&t=30s`).targetKey);
    assert.notEqual(classifyPage(A).targetKey, classifyPage(`${A}&list=PL1`).targetKey);
});

test('without a confirmed threshold no viewport is narrow, wide or applicable', () => {
    assert.equal(NARROW_MAX_WIDTH_PX, null);
    const viewport = { status: 'MEASURED', width: 300, height: 600 };
    assert.equal(classifyViewport(viewport), 'UNKNOWN');
    assert.equal(evaluateApplicability(classifyPage(A), 'UNKNOWN'), 'UNKNOWN');
    assert.equal(classifyViewport(viewport, 500), 'NARROW');
    assert.equal(classifyViewport({ status: 'INVALID' }, 500), 'UNKNOWN');
    assert.equal(evaluateApplicability(classifyPage(A), 'NARROW'), 'APPLICABLE');
    assert.equal(evaluateApplicability(classifyPage(A), 'WIDE'), 'NOT_APPLICABLE');
    assert.equal(evaluateApplicability(classifyPage(HOME), 'NARROW'), 'NOT_APPLICABLE');
});

test('direct watch access publishes a snapshot after one frame', () => {
    const { browser, runtime } = started();
    assert.equal(runtime.getCurrent(), null);
    assert.equal(browser.frames.size, 1);
    browser.runFrame();
    assert.equal(runtime.getCurrent().snapshot.target.videoId, 'AAAAAAAAAAA');
    assert.equal(runtime.getCurrent().applicability, 'UNKNOWN');
    assert.equal(browser.frames.size, 0, 'no continuous rAF');
});

test('non-watch, Shorts and unknown pages hold no frame or observer', () => {
    for (const href of [HOME, 'https://www.youtube.com/shorts/x', 'https://www.youtube.com/live/x']) {
        const { browser, runtime } = started({ href });
        assertIdle(browser);
        browser.window.emit('resize');
        assertIdle(browser);
        assert.equal(runtime.getCurrent(), null);
    }
});

test('SPA entry finds a watch root that is inserted later', () => {
    const { browser, runtime } = started({ href: HOME, root: null });
    browser.navigate(A);
    browser.runFrame();
    assert.equal(runtime.getCurrent().snapshot.watchRoot.status, 'MISSING');
    const root = browser.manager.append(watchRoot('AAAAAAAAAAA'));
    browser.mutate(browser.manager, { added: [root] });
    browser.runFrame();
    assert.equal(runtime.getCurrent().snapshot.watchRoot.status, 'MEASURED');
});

test('leaving releases everything and revisiting starts a new generation', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const before = runtime.getCurrent().snapshot;
    browser.navigate(HOME);
    assertIdle(browser);
    assert.equal(runtime.getCurrent(), null);
    browser.navigate(A);
    browser.runFrame();
    assert.ok(runtime.getCurrent().snapshot.identity.generation > before.identity.generation);
    assert.equal(runtime.findStaleField(before), 'generation');
});

test('A to B to A rejects callbacks captured during the first A', () => {
    const { browser, runtime } = started();
    let calls = 0;
    const work = runtime.guard(() => { calls += 1; });
    work();
    assert.equal(calls, 1);
    const [staleFrame] = browser.allFrames;
    const staleObservers = () => [...browser.observers.mutation];
    browser.runFrame();
    const oldObservers = staleObservers();
    browser.navigate(B);
    browser.navigate(A);
    work();
    assert.equal(calls, 1, 'guarded callback is dropped');
    // Simulate callbacks that were already queued when they were cancelled.
    const { revision } = runtime.getStatus();
    staleFrame();
    oldObservers.forEach((observer) => observer.callback([{ type: 'attributes' }]));
    assert.equal(runtime.getStatus().revision, revision);
    assert.equal(runtime.getCurrent(), null);
    assert.equal(browser.frames.size, 1, 'newer pending frame survives');
    browser.runFrame();
    assert.equal(runtime.getCurrent().snapshot.target.videoId, 'AAAAAAAAAAA');
});

test('a URL change invalidates the snapshot even before any event arrives', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const { snapshot } = runtime.getCurrent();
    browser.window.location.href = B;
    assert.equal(runtime.findStaleField(snapshot), 'targetKey');
    assert.equal(runtime.getCurrent(), null);
});

test('resize, orientation and VisualViewport bursts share one frame', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const { snapshot } = runtime.getCurrent();
    const { window } = browser;
    window.emit('resize');
    window.screen.orientation.emit('change');
    window.visualViewport.emit('resize');
    window.visualViewport.emit('scroll');
    [...browser.observers.resize][0].callback([]);
    assert.equal(browser.frames.size, 1);
    assert.equal(runtime.findStaleField(snapshot), 'revision');
    browser.runFrame();
    assert.notEqual(runtime.getCurrent(), null);
    assert.equal(browser.frames.size, 0);
});

test('unrelated DOM changes do not schedule work', () => {
    const { browser } = started();
    browser.runFrame();
    const root = browser.manager.children[0];
    browser.mutate(root, { added: [{ nodeType: 3 }] });
    assert.equal(browser.frames.size, 0);
});

test('repeated events and starts do not add listeners or observers', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const listeners = browser.listenerCount();
    const observers = browser.observers.mutation.size;
    assert.equal(runtime.start(), false);
    for (let i = 0; i < 5; i += 1) {
        browser.window.emit('resize');
        browser.runFrame();
        browser.navigate(i % 2 ? A : B);
        browser.runFrame();
    }
    assert.equal(browser.listenerCount(), listeners);
    assert.equal(browser.observers.mutation.size, observers);
    assert.equal(browser.observers.resize.size, 1);
});

test('destroy removes everything and a restart works with a new generation', () => {
    const { browser, runtime } = started();
    let calls = 0;
    const work = runtime.guard(() => { calls += 1; });
    browser.runFrame();
    runtime.destroy();
    assertIdle(browser);
    assert.equal(browser.listenerCount(), 0);
    browser.window.emit('resize');
    assertIdle(browser);
    runtime.start();
    work();
    assert.equal(calls, 0);
    browser.runFrame();
    assert.notEqual(runtime.getCurrent(), null);
});

test('pagehide suspends and pageshow resumes for the back/forward cache', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const { snapshot } = runtime.getCurrent();
    browser.window.emit('pagehide');
    browser.window.emit('resize');
    assertIdle(browser);
    assert.equal(runtime.getCurrent(), null);
    browser.window.emit('pageshow');
    browser.runFrame();
    assert.equal(runtime.findStaleField(snapshot), 'generation');
    assert.notEqual(runtime.getCurrent(), null);
});

test('crossing into a wide viewport cleans up and returning resumes', () => {
    const { browser, runtime } = started({}, { narrowMaxWidthPx: 500 });
    browser.runFrame();
    assert.equal(runtime.getCurrent().applicability, 'APPLICABLE');
    browser.resizeTo(501);
    assertIdle(browser);
    assert.equal(runtime.getStatus().applicability, 'NOT_APPLICABLE');
    browser.resizeTo(412);
    browser.runFrame();
    assert.equal(runtime.getCurrent().applicability, 'APPLICABLE');
});

test('a release tells when only the video is another one, and everything ends when it ends meanwhile', () => {
    const { browser, runtime } = started();
    browser.runFrame();
    const heard = [];
    let onRelease = () => {};
    for (const name of ['a', 'b']) runtime.subscribe({ release(detail) { heard.push([name, detail?.isNextVideo ?? false]); onRelease(name); } });
    browser.navigate(B);
    assert.deepEqual(heard.splice(0), [['a', true], ['b', true]]);
    browser.navigate(HOME);
    assert.deepEqual(heard.splice(0), [['a', false], ['b', false]]);
    browser.navigate(A);
    browser.navigate(B);
    heard.length = 0;
    browser.window.emit('pagehide');
    assert.deepEqual(heard.splice(0).map(([, isNext]) => isNext), [false, false]);
    browser.window.emit('pageshow');
    heard.length = 0;
    // The first one ends the runtime while the second has not heard of anything yet.
    onRelease = (name) => { if (name === 'a') { onRelease = () => {}; runtime.destroy(); } };
    browser.navigate(A);
    for (const name of ['a', 'b']) assert.equal(heard.findLast(([who]) => who === name)[1], false, name);
});

test('without the Navigation API popstate still drives navigation', () => {
    const { browser, runtime } = started({ navigation: false, visualViewport: false });
    assert.equal(runtime.getStatus().navigationSource, 'popstate-only');
    browser.window.location.href = HOME;
    browser.window.emit('popstate');
    assertIdle(browser);
});
