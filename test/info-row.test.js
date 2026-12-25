// The line of the details that tells views, date and tags: the width correction may
// let it break, so that a link at its end stays whole. Synthetic layout with the sizes
// that were read on a device; it does not prove the DOM of the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeElement } = require('./fixtures/fake-browser.js');
const { createColumnPage, addInfoRow } = require('./fixtures/column-page.js');
const { SETTINGS } = require('../src/watch-column-policy.js');

// device: the rest of the page reaches 18px beyond a corrected column, 16px as it is.
const DEVICE = { isPlayerOutside: true, overhang: (width) => (width > 420 ? 16 : 18) };

function createPage({ row = {}, css = DEVICE, change = null, ...options } = {}) {
    let info = null;
    const context = createColumnPage({ ...options, setup(parts) {
        Object.assign(parts.css, css);
        info = addInfoRow(parts, row);
        change?.(info, parts);
    } });
    const read = () => {
        const [, left, width] = info.link.rect;
        return { right: left + width, limit: info.row.rect[1] + info.row.rect[2] };
    };
    return Object.assign(context, { info, isWhole: () => read().right <= read().limit + 1 });
}
const resize = (context) => { context.window.emit('resize'); context.wait(); };
const names = SETTINGS.map(({ name }) => name);

test('device: every choice of gutters alone puts the link out of reach or leaves the page too wide', () => {
    // A row the correction does not know cannot break, which leaves the gutters.
    const context = createPage({ row: { hasBox: false } });
    context.wait();
    assert.equal(context.isApplied(), false);
    assert.equal(context.excess(), 24);
    assert.ok(context.events.includes('RELEASED:controls-lost'), context.events.join(' '));
    assert.equal(context.events.at(-1), 'STOPPED:failed-here-before');
    assert.deepEqual(context.info.row.attributes, {});
});

test('device: with a line break the page fits, and the whole link is seen', () => {
    const context = createPage();
    assert.equal(context.isWhole(), false, 'a part of it is cut off by the page itself');
    context.wait();
    assert.equal(context.excess(), 0, context.events.join(' '));
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
    assert.ok(context.info.isMarked() && context.isWhole());
    assert.deepEqual(context.paints.filter(({ isApplied, excess }) => isApplied && excess > 0), []);
    const writes = context.info.row.writes + context.primary.writes;
    for (let count = 0; count < 5; count += 1) resize(context);
    assert.equal(context.info.row.writes + context.primary.writes, writes, 'nothing is written at rest');
});

test('the gutters are tried with a line break first, and without one as before', () => {
    assert.deepEqual(names, ['half', 'half-left', 'half-room', 'none', 'room']
        .flatMap((name, index, all) => (index ? [] : [...all.map((item) => `${item}+lines`), ...all])));
});

test('a line whose links have room is left alone', () => {
    const context = createPage({ change: ({ state }) => { state.left = 200; } });
    context.wait();
    assert.equal(context.excess(), 0);
    assert.equal(context.info.isMarked(), false);
    assert.equal(context.info.row.writes, 0);
});

test('a link that loses a part of what was seen is a reason, although its middle stays', () => {
    // Whole in the page as it is, and 8px short in the corrected one.
    const context = createPage({ css: {}, change: ({ state }) => { state.left = 300; } });
    assert.ok(context.isWhole());
    context.wait();
    assert.ok(context.info.isMarked() && context.isWhole());
    assert.equal(context.excess(), 0);
});

test('a box that cannot get higher does not count as showing the second line', () => {
    const context = createPage({ row: { height: 20 } });
    context.wait();
    assert.equal(context.info.isMarked(), false);
    assert.equal(context.isApplied(), false, 'the protection of the link stays');
    assert.ok(context.events.includes('RELEASED:controls-lost'));
    assert.deepEqual(context.info.row.attributes, {});
});

test('text that grows later: chosen again once, and not again while it changes', () => {
    const context = createPage({ change: ({ state }) => { state.left = 200; } });
    context.wait();
    assert.equal(context.info.isMarked(), false);
    context.info.state.left = 310;
    resize(context);
    assert.ok(context.info.isMarked() && context.isWhole());
    assert.match(context.rechecks[0], /^started:link-cut-off:/);
    assert.equal(context.rechecks[1], 'ended:confirmed');
    for (const left of [335, 200, 345, 210, 330]) {
        context.info.state.left = left;
        resize(context);
        assert.ok(context.isWhole(), String(left));
        assert.equal(context.excess(), 0);
    }
    assert.equal(context.rechecks.filter((row) => row.startsWith('started')).length, 1);
});

test('where breaking does not work, a confirmed width stays and is not chosen again and again', () => {
    const context = createPage({ row: { height: 20 }, css: {}, change: ({ state }) => { state.left = 200; } });
    context.wait();
    context.info.state.left = 320; // the middle stays in reach
    resize(context);
    assert.ok(context.isApplied());
    assert.equal(context.info.isMarked(), false);
    const count = context.rechecks.length;
    for (let left = 321; left < 332; left += 1) {
        context.info.state.left = left;
        resize(context);
    }
    // To and fro is no reason either.
    for (let round = 0; round < 12; round += 1) {
        context.info.state.left = round % 2 ? 320 : 200;
        resize(context);
    }
    assert.ok(context.isApplied());
    assert.equal(context.rechecks.length, count);
});

// A page that has needed another setting until there were no more choices: a button
// that cannot be reached with the former one, each time.
function openExhausted() {
    let end = 437;
    const context = createPage({
        css: { isPlayerOutside: true, need: (width) => (width > 420 ? width + 12 : 400.4) },
        change({ state }, { details }) {
            state.left = 200;
            const actions = details.append(new FakeElement('div', { id: 'actions' }));
            actions.computed = { overflowX: 'hidden' };
            Object.defineProperty(actions, 'rect', { get: () => details.rect });
            Object.defineProperty(actions.append(new FakeElement('button')), 'rect', {
                get: () => [300, details.rect[1] + end - 60, 60, 36]
            });
        }
    });
    context.wait();
    for (let round = 0; round < 20 && countStarted(context) < 8; round += 1) {
        end = round % 2 ? 437 : 360;
        context.css.overhang = round % 2 ? 0 : 18.4;
        resize(context);
    }
    assert.equal(countStarted(context), 8);
    assert.ok(context.isApplied());
    assert.equal(context.excess(), 0);
    return Object.assign(context, { moveButton: (value) => { end = value; } });
}
const countStarted = ({ rechecks }) => rechecks.filter((row) => row.startsWith('started')).length;

test('no more choices: a link that is cut off does not take the width back', () => {
    const context = openExhausted();
    context.info.state.left = 320;
    resize(context);
    assert.equal(countStarted(context), 8);
    assert.ok(context.isApplied(), context.events.at(-1));
    assert.equal(context.excess(), 0);
    assert.equal(context.rechecks.at(-1), 'ignored:link-cut-off:too-many-choices');
});

test('no more choices: a cut link does not hide that the column makes the page too wide', () => {
    const run = (left, order = ['both']) => {
        const context = openExhausted();
        const { writes } = context.primary;
        for (const step of order) {
            if (step !== 'wide') context.info.state.left = left;
            if (step !== 'link') context.css.wideChild = 450;
            resize(context);
        }
        assert.equal(context.isApplied(), false, `${left} ${order}: ${context.events.at(-1)}`);
        assert.ok(context.events.includes('RELEASED:wide-again'));
        assert.equal(countStarted(context), 8);
        assert.ok(context.primary.writes > writes);
        const after = context.primary.writes;
        for (let round = 0; round < 3; round += 1) resize(context);
        assert.equal(context.primary.writes, after, 'and it stays that way');
        return context.excess();
    };
    const control = run(200);
    assert.equal(control, 31);
    assert.equal(run(320), control);
    assert.equal(run(320, ['link', 'wide']), control);
});

test('no more choices: a lost control counts more than a link that is cut off', () => {
    const context = openExhausted();
    context.info.state.left = 320;
    context.moveButton(470);
    resize(context);
    assert.equal(context.isApplied(), false);
    assert.ok(context.events.includes('RELEASED:controls-out-of-reach'));
});

test('something else that is too wide: ignored as before, also with a link that is cut off', () => {
    const exhausted = openExhausted();
    exhausted.info.state.left = 320;
    exhausted.css.detachedWide = 460;
    resize(exhausted);
    assert.ok(exhausted.isApplied());
    assert.equal(exhausted.rechecks.at(-1), 'ignored:wide-again:not-from-column');

    const context = createPage({ change: ({ state }) => { state.left = 200; } });
    context.wait();
    context.info.state.left = 320;
    context.css.detachedWide = 460;
    resize(context);
    assert.ok(context.isApplied());
    assert.deepEqual(context.rechecks, ['ignored:wide-again:not-from-column']);
    // The link has not been given up: it is the only thing left now.
    context.css.detachedWide = 0;
    resize(context);
    assert.equal(countStarted(context), 1);
    assert.ok(context.info.isMarked() && context.isWhole());
    assert.equal(context.excess(), 0);
});

test('a width that is kept because it is better than none stays when a link is cut off', () => {
    const context = createPage({ css: { isPlayerOutside: true }, change: ({ state }) => { state.left = 200; } });
    context.wait();
    context.css.wideChild = 420;
    resize(context);
    assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
    const [excess, count, { writes }] = [context.excess(), countStarted(context), context.primary];
    assert.ok(excess > 1 && excess < 24, String(excess));
    for (const left of [320, 200, 320]) {
        context.info.state.left = left;
        resize(context);
        assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
        assert.equal(context.excess(), excess);
        assert.equal(countStarted(context), count);
    }
    assert.equal(context.primary.writes, writes);
    // More than what it was kept for is still a reason to look again.
    context.css.wideChild = 450;
    resize(context);
    assert.equal(countStarted(context), count + 1);
});

test('landscape, fullscreen, another page and the end undo the line break', () => {
    const leave = {
        landscape: (context) => { context.change(context.LANDSCAPE); context.settle(); },
        fullscreen: ({ browser, document }) => browser.setFullscreen(document),
        home: ({ browser }) => browser.navigate('https://www.youtube.com/'),
        end: ({ window }) => window.emit('pagehide')
    };
    for (const [name, act] of Object.entries(leave)) {
        const context = createPage();
        context.wait();
        assert.ok(context.info.isMarked(), name);
        act(context);
        assert.deepEqual(context.info.row.attributes, {}, name);
        assert.deepEqual(context.primary.attributes, {}, name);
    }
    const turned = createPage();
    turned.wait();
    for (let round = 0; round < 3; round += 1) {
        turned.change(turned.LANDSCAPE);
        turned.wait();
        assert.equal(turned.info.isMarked(), false);
        turned.change(turned.PORTRAIT);
        turned.wait();
        assert.ok(turned.info.isMarked() && turned.isWhole());
        assert.equal(turned.excess(), 0);
    }
});

test('a setting without any excess comes before one that is within the tolerance', () => {
    // The page can still be scrolled by that pixel.
    const css = { isPlayerOutside: true, overhang: (width) => (width < 396 && width > 395 ? 9 : width > 420 ? 16 : 0) };
    const context = createColumnPage({ setup: (parts) => Object.assign(parts.css, css) });
    context.wait();
    assert.equal(context.excess(), 0);
    const all = createColumnPage({ setup: (parts) => { parts.css.detachedWide = 412; } });
    all.wait();
    assert.ok(all.isApplied(), 'one pixel in all of them is no failure');
    assert.equal(all.excess(), 1);
    const second = createColumnPage({ setup: (parts) => Object.assign(parts.css, { isPlayerOutside: true, detachedWide: 412, overhang: 16 }) });
    second.wait();
    assert.ok(second.isApplied());
    assert.deepEqual(second.settings(), [], 'chosen before anything is painted');
});
