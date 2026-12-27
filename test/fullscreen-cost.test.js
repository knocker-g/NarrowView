// What is read, observed and looked for in fullscreen. A phone pays for each of it at the
// moment in which the page lays itself out anew.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, FakeElement } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');

const FULL = ['previous', 'play', 'next', 'mute', 'time'];

function open() {
    const page = createFullscreenPage({ connect: false, controls: { left: FULL } });
    page.lifecycle.destroy();
    page.details.append(new FakeElement('button', { rect: [320, 0, 48, 36] }));
    page.root.querySelectorAll('*').filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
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
