// What is read, observed and looked for in fullscreen. A phone pays for each of it at the
// moment in which the page lays itself out anew.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, createBrowser, createConnectedRuntime, FakeElement, watchRoot } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');

const FULL = ['previous', 'play', 'next', 'mute', 'time'];

function open() {
    const page = createFullscreenPage({ connect: false, controls: { left: FULL } });
    page.lifecycle.destroy();
    page.details.append(new FakeElement('button', { rect: [320, 0, 48, 36] }));
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    const told = loadProduct(page.window);
    page.wait();
    return { ...page, told, runtime: page.window.YouTubeNarrowViewRuntime };
}
const observed = ({ browser }) => new Set([...browser.observers.resize].flatMap(({ targets }) => [...targets.keys()]));

test('in fullscreen only what works there is read and observed, and all of the page again afterwards', () => {
    const session = open();
    const isPage = () => {
        const { elements, column, parts, chatStack } = session.runtime.getCurrent().snapshot;
        return [column, parts, chatStack, elements.column, elements.title, elements.chatStack].map((value) => value !== undefined);
    };
    const button = session.details.querySelector('button');
    assert.deepEqual([isPage(), observed(session).has(button)], [Array(6).fill(true), true]);
    session.enter();
    session.wait();
    assert.deepEqual([isPage(), observed(session).has(button)], [Array(6).fill(false), false]);
    session.exit();
    session.wait();
    assert.deepEqual([isPage(), observed(session).has(button)], [Array(6).fill(true), true]);
    assert.deepEqual(session.told, []);
});

test('the button between the groups is observed until it is placed, and again when it goes back', () => {
    const session = open();
    session.enter();
    session.settle();
    assert.equal(observed(session).has(session.buttons.gridButton), true);
    session.wait();
    session.window.emit('resize');
    session.settle();
    assert.equal(observed(session).has(session.buttons.gridButton), false);
    session.player.classes = ['ytp-fullscreen-grid-active'];
    session.window.emit('resize');
    session.wait();
    session.window.emit('resize');
    session.settle();
    assert.equal(observed(session).has(session.buttons.gridButton), true);
});

test('one measurement looks for each of the main boxes once, however many corrections there are', () => {
    const session = open();
    session.enter();
    session.wait();
    const counts = {};
    const { querySelectorAll } = session.root;
    session.root.querySelectorAll = (selector) => {
        counts[selector] = (counts[selector] ?? 0) + 1;
        return querySelectorAll.call(session.root, selector);
    };
    session.window.emit('resize');
    session.browser.runFrame();
    // The reading, what to observe, and what is written to: the picture once more.
    assert.ok(counts['video.html5-main-video'] <= 5, JSON.stringify(counts));
    assert.ok(counts['#movie_player'] <= 9, JSON.stringify(counts));
    assert.equal(counts['#primary'], undefined);
});

test('a change in the details is of no interest in fullscreen', () => {
    const session = open();
    const record = { type: 'childList', target: session.details, addedNodes: [new FakeElement('button')], removedNodes: [] };
    const isHeard = () => {
        const { revision } = session.runtime.getStatus();
        [...session.browser.observers.mutation].forEach(({ callback }) => callback([record]));
        return session.runtime.getStatus().revision !== revision;
    };
    assert.equal(isHeard(), true);
    session.enter();
    session.wait();
    assert.equal(isHeard(), false);
});

// Reads that need a layout, and the writes that make the next one lay out the page again.
function watchLayouts({ root, browser }) {
    const order = [];
    for (const element of root.querySelectorAll('*').concat(root)) {
        const { getClientRects, setAttribute } = element;
        element.getClientRects = () => { order.push('read'); return getClientRects.call(element); };
        element.setAttribute = (...args) => {
            if (args[0].startsWith('data-ynv-')) order.push('write');
            setAttribute(...args);
        };
    }
    return () => {
        order.length = 0;
        browser.runFrame();
        const first = order.indexOf('write');
        return { writes: order.filter((step) => step === 'write').length, readsAfter: first < 0 ? 0 : order.slice(first).filter((step) => step === 'read').length };
    };
}

test('what several corrections write in one frame does not make the page lay out between them', () => {
    const session = open();
    session.enter();
    const measure = watchLayouts(session);
    let seen = { writes: 0, readsAfter: 0 };
    for (let step = 0; step < 12; step += 1) {
        const now = measure();
        if (now.writes > seen.writes) seen = now;
        session.browser.runTimers();
        session.window.emit('resize');
    }
    assert.ok(seen.writes >= 2, JSON.stringify(seen));
    assert.equal(seen.readsAfter, 0, JSON.stringify(seen));
});

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
function connect() {
    const browser = createBrowser({ href: A, root: watchRoot('AAAAAAAAAAA') });
    return { browser, root: browser.manager.children[0], ...createConnectedRuntime(browser) };
}

test('within one pass a box is looked for once, but one that was taken out is looked for again', () => {
    const { adapter, root } = connect();
    const player = root.children[0];
    let asked = 0;
    player.getClientRects = () => { asked += 1; return [player.rect]; };
    adapter.inOnePass(() => {
        const before = adapter.resolve('player');
        assert.equal(adapter.resolve('player').nodeId, before.nodeId);
        assert.equal(asked, 1);
        player.detach();
        player.isConnected = false;
        root.append(new FakeElement('div', { id: 'movie_player', rect: [56, 0, 412, 232] }));
        assert.notEqual(adapter.resolve('player').nodeId, before.nodeId);
    });
});

test('nothing outlives its pass, also when the work in it throws', () => {
    const { adapter, root } = connect();
    const first = adapter.inOnePass(() => adapter.resolve('player'));
    assert.throws(() => adapter.inOnePass(() => { adapter.readIdentity(); throw new Error('injected'); }), /injected/);
    root.children[0].detach(); // nothing tells that it is not connected any more
    root.append(new FakeElement('div', { id: 'movie_player', rect: [56, 0, 412, 232] }));
    assert.notEqual(adapter.resolve('player').nodeId, first.nodeId);
    assert.notEqual(adapter.inOnePass(() => adapter.resolve('player')).nodeId, first.nodeId);
});

test('a second reading in one pass finds what is there by then, and no size is ever kept', () => {
    const { adapter, root } = connect();
    adapter.inOnePass(() => {
        assert.equal(adapter.read().elements.player.rect.width, 412);
        root.children[0].place([56, 0, 300, 169]);
        assert.equal(adapter.read().elements.player.rect.width, 300);
        root.children[0].place(null);
        assert.equal(adapter.read().elements.player.status, 'NOT_RENDERED');
    });
});

test('a button that fades is told from a move of the player without a layout', () => {
    const { adapter, root } = connect();
    const button = root.children[1].append(new FakeElement('button', { rect: [320, 0, 48, 36] }));
    let asked = 0;
    root.getClientRects = () => { asked += 1; return [root.rect]; };
    assert.deepEqual([adapter.affectsGeometry(button), adapter.affectsGeometry(null), asked], [false, false, 0]);
    assert.equal(adapter.affectsGeometry(root.children[0]), true);
    assert.equal(adapter.affectsGeometry(root), true);
});

test('an event of the page waits for the frame with its layout, one of the window does not', () => {
    const { browser, lifecycle } = connect();
    let asked = 0;
    const { clientWidth } = browser.document;
    Object.defineProperty(browser.document, 'clientWidth', { configurable: true, get: () => { asked += 1; return clientWidth; } });
    lifecycle.start();
    browser.runFrame();
    const count = (act) => { asked = 0; act(); return asked; };
    assert.equal(count(() => lifecycle.requestMeasure('settle-check')), 0);
    assert.equal(lifecycle.getStatus().framePending, true);
    assert.ok(count(() => browser.window.emit('resize')) > 0);
    // Another video is not one of them: it is released at once.
    const { generation } = lifecycle.getStatus();
    browser.window.location.href = A.replace(/A+$/, 'BBBBBBBBBBB');
    lifecycle.requestMeasure('settle-check');
    assert.equal(lifecycle.getStatus().generation, generation + 1);
});

test('what is asked for by one result runs out together, from the last one on, and leads to one measurement', () => {
    const { browser, lifecycle } = connect();
    const ran = [];
    const taken = {};
    let results = 0;
    const ask = (name) => lifecycle.subscribe({ result: () => {
        if (results > 1) return;
        taken[name] = lifecycle.after(lifecycle.guard(() => { ran.push(name); lifecycle.requestMeasure('settle-check'); }), 300);
    } });
    lifecycle.subscribe({ result: () => { results += 1; } });
    ['a', 'b', 'c'].forEach(ask);
    lifecycle.start();
    browser.runFrame();
    assert.deepEqual([...browser.timers.values()].map(({ delay }) => delay), [300]);
    taken.b();
    assert.equal(browser.timers.size, 1, 'the others still wait');
    browser.runTimers();
    assert.deepEqual(ran, ['a', 'c']);
    assert.equal(browser.frames.size, 1);
    browser.runFrame();
    assert.equal(results, 2);
});

test('the last one that is taken back takes the timer with it, also while the result is still told', () => {
    const { browser, lifecycle } = connect();
    let take = null;
    lifecycle.subscribe({ result: () => { lifecycle.after(() => assert.fail(), 300)(); take = lifecycle.after(() => assert.fail(), 100); } });
    lifecycle.start();
    browser.runFrame();
    assert.deepEqual([...browser.timers.values()].map(({ delay }) => delay), [100]);
    take();
    assert.equal(browser.timers.size, 0);
    lifecycle.after(() => assert.fail(), 300)();
    assert.equal(browser.timers.size, 0, 'outside of a result it is the same');
});

test('one of them that throws takes none of the others with it, and one can take back a later one', () => {
    const { browser, lifecycle } = connect();
    const ran = [];
    let last = null;
    lifecycle.subscribe({ result: () => {
        lifecycle.after(() => { ran.push('bad'); throw new Error('injected'); }, 300);
        lifecycle.after(() => { ran.push('next'); last(); }, 300);
        last = lifecycle.after(() => ran.push('taken'), 300);
    } });
    lifecycle.start();
    browser.runFrame();
    assert.throws(() => browser.runTimers(), /injected/);
    assert.deepEqual(ran, ['bad', 'next']);
});

test('nothing of an earlier page runs in a later one', () => {
    const { browser, lifecycle } = connect();
    let ran = 0;
    lifecycle.subscribe({ result: () => { lifecycle.after(lifecycle.guard(() => { ran += 1; }), 300); } });
    lifecycle.start();
    browser.runFrame();
    browser.navigate(A.replace(/A+$/, 'BBBBBBBBBBB'));
    browser.runTimers();
    assert.equal(ran, 0);
});

test('fullscreen of which no event has told is noticed with whatever comes first', () => {
    const { browser, lifecycle } = connect();
    lifecycle.start();
    browser.runFrame();
    browser.document.fullscreenElement = browser.document.documentElement;
    lifecycle.requestMeasure('settle-check');
    assert.equal(lifecycle.getStatus().fullscreen, 'DOCUMENT', 'before the frame');
});
