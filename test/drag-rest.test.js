// What the page's own drag of the player leaves behind, and a picture that waits for the page to
// be back in its place: in the product as it is loaded. The page is synthetic. That its drag is
// left like this at all was tried in a browser, with the public script of the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEVICE, openMoved } = require('./fixtures/moved-page.js');
const { insertAfter } = require('./fixtures/product-page.js');
const policy = require('../src/drag-rest-policy.js');

const WITHOUT = { missing: ['src/drag-rest-policy.js'] };

test('without the correction the page is as the device has shown it', () => {
    const page = openMoved(WITHOUT);
    for (const [index, shift] of DEVICE.shifts.entries()) {
        page.goFullscreen();
        page.drag(shift);
        page.goPage();
        assert.equal(page.top(), DEVICE.movedPlayer[index]);
        page.goFullscreen();
        assert.equal(page.top(), shift);
        // By 38 the whole picture is still on the screen, to a pixel.
        assert.deepEqual([page.isFitted(), page.blockOf('fullscreenVideo')], shift === 61 ? [false, 'candidate-not-visible'] : [true, 'policy-agreed']);
    }
});

test('through swipes, turns, the normal page and fullscreen again nothing is moved', () => {
    const page = openMoved();
    assert.deepEqual([page.top(), page.isMarked()], [56, false], 'nothing is there to be taken back');
    for (const shift of [...DEVICE.shifts, 100, 1]) {
        page.goFullscreen();
        assert.deepEqual([page.isMarked(), page.isFitted()], [true, true]);
        const { writes } = page.root;
        page.drag(shift); // while the finger moves nothing is measured or written
        assert.deepEqual([page.top(), page.browser.frames.size, page.browser.timers.size, page.root.writes - writes], [0, 0, 0, 0]);
        page.lift();
        assert.deepEqual([page.top(), page.isFitted()], [0, true]);
        page.goPage();
        assert.deepEqual([page.top(), page.isMarked()], [56, true]);
        page.goFullscreen();
        assert.deepEqual([page.top(), page.isFitted()], [0, true]);
        page.goPage();
    }
    assert.deepEqual(page.told, []);
});

test('the mark goes when the page has tidied up, and nothing of the page is written', () => {
    const page = openMoved();
    page.goFullscreen();
    page.drag(61);
    page.goPage();
    page.drag(61, { isEnded: true });
    page.lift();
    assert.deepEqual([page.isMarked(), page.top()], [false, 56]);
    assert.deepEqual(Object.keys(page.root.attributes).filter((name) => ['style', 'class'].includes(name)), []);
});

test('on the normal page: a drag that goes on is the page\'s, what is left of one is taken back', () => {
    const page = openMoved();
    page.drag(30);
    assert.deepEqual([page.top(), page.isMarked(), page.browser.frames.size], [86, false, 0]);
    page.browser.emitDocument('touchend', page.video, { touches: [{}] });
    assert.equal(page.browser.frames.size, 0, 'another finger is still there');
    page.lift('touchcancel');
    assert.deepEqual([page.top(), page.isMarked()], [56, true]);
    page.lift();
    const { writes } = page.root;
    for (let count = 0; count < 5; count += 1) {
        page.browser.emitDocument('touchend', page.video, { touches: [] });
        assert.equal(page.browser.frames.size, 0, 'nothing is new');
    }
    assert.equal(page.root.writes, writes);
    // The page lets go of it by itself and moves it away.
    const other = openMoved();
    other.state.animations = [{ playState: 'running' }];
    other.drag(80);
    other.lift();
    assert.equal(other.isMarked(), false);
    other.drag(80, { isEnded: true });
    other.state.animations = [];
    other.lift();
    assert.deepEqual([other.isMarked(), other.top()], [false, 56]);
});

test('a touch on a page that was never dragged is not measured', () => {
    const page = openMoved();
    for (const isFinger of [true, false]) {
        page.input.isFinger = isFinger;
        page.browser.emitDocument('touchend', page.video, { touches: [] });
        assert.equal(page.browser.frames.size, 0);
    }
    page.drag(30); // of a mouse
    page.browser.emitDocument('touchend', page.video, { touches: [] });
    assert.equal(page.browser.frames.size, 0);
});

test('it is there with the first measurement in fullscreen, stays for the next video, and no touch is measured there', () => {
    const page = openMoved();
    page.enter(DEVICE.fullscreen);
    page.browser.runFrame();
    assert.equal(page.isMarked(), true, 'before anything has come to rest');
    page.wait();
    page.again();
    page.browser.emitDocument('touchend', page.video, { touches: [] });
    assert.equal(page.browser.frames.size, 0);
    page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    assert.equal(page.isMarked(), true);
});

test('moved by anything else it stands back, and the picture comes back by itself', () => {
    for (const shift of [...DEVICE.shifts, -61, 5]) {
        const page = openMoved();
        page.goFullscreen();
        assert.deepEqual([page.isFitted(), page.watching.size], [true, 0], 'nothing is watched while all is well');
        page.state.shift = shift;
        page.again();
        assert.equal(page.top(), shift, 'the cause is not known: nothing is hidden');
        if (Math.abs(shift) <= 38) { assert.equal(page.isFitted(), true); continue; } // still on the screen
        assert.deepEqual([page.isFitted(), page.blockOf('fullscreenVideo'), page.watching.size], [false, 'candidate-not-visible', 1]);
        assert.equal(page.see(), 0, 'how it is now is known');
        page.again();
        page.again();
        assert.deepEqual([page.watching.size, page.state.observers], [1, 1], 'one, however often it is measured');
        assert.equal(page.isFitted(), false);
        page.state.shift = 0;
        page.see();
        assert.deepEqual([page.isFitted(), page.watching.size], [true, 0]);
        assert.ok(page.box().every((value, index) => Math.abs(value - DEVICE.fitted[index]) < 0.5), String(page.box()));
        assert.deepEqual(page.told, []);
    }
});

test('back before the browser has told where it was, left meanwhile, and without that observer', () => {
    const early = openMoved();
    early.goFullscreen();
    early.state.shift = 61;
    early.again();
    early.state.shift = 0;
    early.see();
    assert.equal(early.isFitted(), true);

    const left = openMoved();
    left.goFullscreen();
    left.state.shift = 61;
    left.again();
    assert.equal(left.watching.size, 1);
    left.state.shift = 0;
    left.goPage();
    assert.equal(left.watching.size, 0);
    left.goFullscreen();
    assert.deepEqual([left.isFitted(), left.watching.size], [true, 0]);

    const gone = openMoved();
    gone.goFullscreen();
    gone.state.shift = 61;
    gone.again();
    assert.equal(gone.watching.size, 1);
    gone.browser.navigate('https://www.youtube.com/');
    gone.wait();
    assert.equal(gone.watching.size, 0, 'nor is it watched on another page');

    const old = openMoved({ withObserver: false });
    old.goFullscreen();
    old.state.shift = 61;
    old.again();
    old.state.shift = 0;
    old.again();
    assert.deepEqual([old.isFitted(), old.told.length], [true, 0]);
});

test('a style sheet without effect, and a fault, take back this one alone', () => {
    const dead = openMoved();
    dead.state.isEffective = false;
    dead.goFullscreen();
    dead.drag(61);
    dead.again();
    assert.deepEqual([dead.isMarked(), dead.player.getAttribute('data-ynv-control-places') !== null, dead.told.length], [false, true, 0]);

    const broken = openMoved({ edit: { 'src/drag-rest-policy.js': insertAfter('function findBlock({ fullscreen, drag }) {', "throw new Error('SECRET');") } });
    broken.goFullscreen();
    assert.deepEqual([broken.isMarked(), broken.isFitted()], [false, true]);
    assert.deepEqual(broken.told, ['YouTubeNarrowView: SUBSCRIBER_FAILED:policy:dragRest']);
});

test('the rules say nothing without a finger, and the style sheet needs the mark and the class', () => {
    const drag = { isTouch: true, isLeft: false, isShifted: false, isMoving: false };
    const at = (state, changes) => ({ fullscreen: { state }, drag: { ...drag, ...changes } });
    assert.equal(policy.findBlock(at('DOCUMENT', { isTouch: false })), 'no-touch-input');
    assert.equal(policy.findBlock(at('ELEMENT')), 'nothing-left');
    assert.equal(policy.findStartBlock(at('NONE', { isLeft: true, isMoving: true })), 'still-moving');
    assert.equal(policy.findFailure(at('NONE', { isLeft: true, isShifted: true })), 'not-effective');
    const css = fs.readFileSync(path.join(__dirname, '../src/drag-rest.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css, /@media \(pointer: coarse\) \{/);
    for (const [, selector] of css.replace(/@media[^{]*\{/, '').matchAll(/([^{}]+)\{[^{}]*\}/g)) {
        assert.match(selector.trim(), /^ytd-watch-flexy\[data-ynv-drag-rest\]\.gesture-dragging/);
    }
    assert.doesNotMatch(css, /\dpx|scroll|touch-action|pointer-events/, 'no amount, and no touch is held up');
});
