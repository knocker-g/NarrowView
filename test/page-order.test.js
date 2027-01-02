// The chat before the playlist in a single column, in the product as it is loaded. The page is
// synthetic: what the style sheet does with real boxes is judged in a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { createOrderPage } = require('./fixtures/order-page.js');

function open(options = {}, before = null) {
    const page = createOrderPage(options);
    page.lifecycle.destroy(); // of the fixture
    before?.(page);
    const told = loadProduct(page.window);
    page.wait();
    const runtime = page.window.YouTubeNarrowViewRuntime;
    return Object.assign(page, {
        told, runtime,
        block: () => runtime.getCurrent().eligibility.pageOrder.reason,
        change(values = {}) { Object.assign(page, values); page.window.emit('resize'); page.wait(); }
    });
}

test('the chat comes before the playlist, on a phone and on a tablet that is held upright', () => {
    for (const view of [[360, 640], [411, 757], [600, 960], [722, 1200], [800, 1280]]) {
        const session = open({ view });
        assert.equal(session.isOrdered(), true, view.join());
        assert.deepEqual(session.told, []);
    }
});

test('opening and closing the playlist writes nothing', () => {
    const session = open();
    const before = session.root.writes;
    for (const listHeight of [74, 460, 74]) session.change({ listHeight });
    assert.equal(session.root.writes, before);
    assert.equal(session.isOrdered(), true);
});

test('without a playlist, with a mouse, on its side, in two columns and beside a fixed chat it is that of the page', () => {
    for (const [options, before, reason] of [
        [{ hasPlaylist: false }, null, 'no-playlist'],
        [{ isFinger: false }, null, 'no-touch-input'],
        [{ view: [757, 411] }, null, 'not-upright'],
        [{}, (page) => { delete page.root.attributes['is-single-column']; }, 'more-than-one-column'],
        [{}, (page) => Object.assign(page.root.attributes, { theater: '', 'fixed-panels': '' }), 'theatre-mode'],
        [{}, (page) => { page.block.detach(); page.root.append(page.block); }, 'chat-and-playlist-not-together'],
        [{}, (page) => page.chat.detach(), 'chat-and-playlist-not-together']
    ]) {
        const session = open(options, before);
        assert.deepEqual([session.isMarked(), session.block(), session.told], [false, reason, []]);
    }
    const other = open({}, (page) => { page.root.attributes.theater = ''; });
    assert.equal(other.isOrdered(), true, 'the theatre mode with the chat below the player');
});

test('it is not begun while the chat has the focus, and stays while it has', () => {
    const session = open({ hasPlaylist: false });
    session.document.activeElement = session.iframe;
    session.change({ hasPlaylist: true });
    assert.equal(session.isMarked(), false);
    session.document.activeElement = null;
    session.change();
    assert.equal(session.isOrdered(), true);
    session.document.activeElement = session.iframe;
    session.change({ listHeight: 74 });
    assert.equal(session.isOrdered(), true);
});

test('turned, in fullscreen and on another video', () => {
    const session = open();
    session.turn([757, 411]);
    session.wait();
    assert.equal(session.isMarked(), false);
    session.turn([411, 757]);
    session.wait();
    assert.equal(session.isOrdered(), true);
    session.browser.setFullscreen(session.document);
    session.wait();
    assert.equal(session.isMarked(), false);
    session.browser.setFullscreen(null);
    session.wait();
    assert.equal(session.isOrdered(), true);
    const { writes } = session.root;
    session.browser.navigate(`https://www.youtube.com/watch?v=${'B'.repeat(11)}`);
    session.root.attributes['video-id'] = 'B'.repeat(11);
    session.change();
    assert.deepEqual([session.isOrdered(), session.root.writes], [true, writes], 'it says nothing about a video');
});

test('without effect, or when the chat loses its width, it is taken back and not tried again', () => {
    for (const [harm, reason] of [[{ isEffective: false }, 'not-effective'], [{ chatWidth: 200 }, 'width-lost']]) {
        const session = open({}, (page) => Object.assign(page, harm));
        session.change();
        assert.deepEqual([session.isMarked(), session.runtime.getStatus().features.pageOrder.state], [false, 'CONNECTED'], reason);
        const { writes } = session.root;
        for (const listHeight of [74, 460]) session.change({ listHeight });
        assert.equal(session.root.writes, writes);
        assert.deepEqual([session.browser.timers.size, session.browser.frames.size], [0, 0]);
    }
});

test('the style sheet: each condition again, only the order, and nothing hidden', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/page-order.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...css.replace(/@media[^{]*\{/, '').matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) => selector.trim());
    assert.equal(selectors.length, 4);
    for (const selector of selectors) {
        assert.ok(selector.startsWith(':root:not(:fullscreen) ytd-watch-flexy[data-ynv-page-order="active"][is-single-column]:not([theater][fixed-panels]) #below'), selector);
    }
    assert.match(css, /@media \(pointer: coarse\) and \(orientation: portrait\), \(pointer: coarse\) and \(max-device-aspect-ratio: 1\/1\) \{/);
    const orders = [...css.matchAll(/#below > ([^{]+)\{\s*order: (-?\d+)/g)].map(([, what, order]) => [what.startsWith('#chat-container') ? 'chat' : 'what another extension has put first', Number(order)]);
    assert.deepEqual(orders, [['chat', -1], ['what another extension has put first', -2]], 'the rest keeps 0');
    assert.doesNotMatch(css, /none;[^}]*display|visibility|opacity|position|overflow|height|transform|pointer-events|scroll|liveflow/i);
});

test('the rules: fullscreen is a reason of its own, whatever the screen is like', () => {
    const { findBlock } = require('../src/page-order-policy.js');
    const snapshot = (state) => ({
        clientViewport: { width: 411, height: 757 }, fullscreen: { state }, theatre: { isSingle: true, isScreenPortrait: true },
        pageOrder: { isTouch: true, isTogether: true, playlist: { left: 0, top: 0, width: 411, height: 100 } }
    });
    assert.deepEqual(['NONE', 'DOCUMENT', 'PLAYER'].map((state) => findBlock(snapshot(state))), [null, 'fullscreen', 'fullscreen']);
});
