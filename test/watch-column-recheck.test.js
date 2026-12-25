// The column correction when the page changes after a failure or after it was
// confirmed. The layout is computed by the fixture; a real browser is not involved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDiagnostics } = require('../src/diagnostics.js');
const { LIMIT } = require('../src/compact-export.js');
const { FakeElement } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');
const { findLostControls, findKeepBlock } = require('../src/watch-column-policy.js');

// device: what the details need, and something that sticks out by a fixed amount.
const CONTENT = { need: (width) => (width > 420 ? width + 12 : 400.4), isPlayerOutside: true };
const STICKING_OUT = { ...CONTENT, overhang: 18.4 };
// Content that does not follow the width of the column.
const FIXED = { need: () => 0, overhang: 0 };

function addControl(row, details, state) {
    const button = row.append(new FakeElement('button'));
    Object.defineProperty(button, 'rect', {
        get: () => [300, details.rect[1] + state.end - 60 - (state.scrolled ?? 0), 60, 36]
    });
    return button;
}

// A page with a row that cuts off what does not fit. row.end: where its last
// button ends, from the left edge of the details on.
function openPage(content = {}, end = 360, options = {}) {
    const row = { end };
    const context = createColumnPage({ ...options, setup({ css, details }) {
        Object.assign(css, STICKING_OUT, content);
        row.element = details.append(new FakeElement('div', { id: 'actions' }));
        row.element.computed = { overflowX: 'hidden' };
        Object.defineProperty(row.element, 'rect', { get: () => details.rect });
        if (end !== null) row.button = addControl(row.element, details, row);
    } });
    const update = (css, next = {}) => {
        Object.assign(row, next);
        context.paints.length = 0;
        context.change(css);
        context.wait();
    };
    context.wait();
    return Object.assign(context, { row, update });
}

const failures = (context) => context.events.filter((event) => event.startsWith('RELEASED')).length;
const assertFits = (context, message) => {
    assert.equal(context.events.at(-1), 'APPLIED:confirmed', `${message}: ${context.events.join(' ')}`);
    assert.equal(context.excess(), 0, message);
};
const assertQuiet = (context, message) => {
    const { writes } = context.primary;
    const count = context.rechecks.length;
    for (let i = 0; i < 10; i += 1) context.update({ scrollX: 0 });
    assert.equal(context.primary.writes, writes, `${message}: no writes`);
    assert.equal(context.rechecks.length, count, `${message}: nothing chosen or told again`);
};

test('a failure is not final: controls that need less room later', () => {
    const context = openPage({}, 445);
    assert.deepEqual(context.events.slice(-2), ['RELEASED:controls-lost', 'STOPPED:failed-here-before']);
    context.row.end = 360;
    context.change({});
    context.settle();
    assert.equal(context.events.at(-1), 'WAITING:settling', 'not before the page has settled');
    context.update({});
    assertFits(context, 'after the row has become shorter');
    assert.deepEqual(context.rechecks, ['started:fewer-controls-beyond:controls-lost', 'ended:confirmed']);
    assert.deepEqual(context.paints.filter(({ isApplied, excess, lost }) => lost || (isApplied && excess)), []);
    assertQuiet(context, 'afterwards');
});

test('a failure is not final: every other cause that has improved', () => {
    const cases = {
        'content is narrower': [{ ...FIXED, wideChild: 430 }, { wideChild: 380 }],
        'sticks out less': [{ overhang: 60 }, { overhang: 18.4 }],
        'the player fits': [{ playerMin: 430, isPlayerOutside: false, overhang: 0 }, { playerMin: 0 }]
    };
    for (const [name, [before, after]] of Object.entries(cases)) {
        const context = openPage(before);
        assert.equal(context.events.at(-1), 'STOPPED:failed-here-before', name);
        context.update(after);
        assertFits(context, name);
    }
    // Two failures at different widths, then content that fits.
    const twice = openPage({ ...FIXED, wideChild: 430 });
    twice.update({ width: 400 });
    twice.update({ width: 411.4, wideChild: 380 });
    assertFits(twice, 'two failures do not end it either');
});

test('without an improvement in the cause it is never tried again', () => {
    const changes = {
        nothing: [{}, {}],
        'more room is needed': [{}, { end: 446 }],
        'less than a pixel': [{}, { end: 444.5 }],
        'less than a pixel of what is too wide': [{ playerMin: 430.4 }, {}, { ...FIXED, playerMin: 430.6, isPlayerOutside: false }],
        scrolled: [{ scrollX: 20 }, {}],
        'the keyboard': [{ height: 330 }, {}],
        'something elsewhere': [{ detachedWide: 460 }, {}]
    };
    for (const [name, [css, next, start]] of Object.entries(changes)) {
        const context = openPage(start, start ? 360 : 445);
        const { writes } = context.primary;
        for (let i = 0; i < 6; i += 1) context.update(css, next);
        assert.equal(context.primary.writes, writes, name);
        assert.deepEqual(context.rechecks, [], name);
    }
});

test('going to and fro is not an improvement, and steps have an end', () => {
    const toAndFro = openPage({ ...FIXED, wideChild: 440 });
    for (let i = 0; i < 20; i += 1) toAndFro.update({ wideChild: i % 2 ? 440 : 436 });
    assert.equal(failures(toAndFro), 2, 'the first time, and once for the improvement');
    const steps = openPage({ ...FIXED, wideChild: 600 });
    for (let i = 1; i <= 30; i += 1) steps.update({ wideChild: 600 - i * 5 });
    assert.equal(failures(steps), 9, 'one, and eight more');
    assert.equal(steps.events.at(-1), 'STOPPED:failed-here-before');
    assertQuiet(steps, 'at the end');
    // Another video begins anew.
    steps.browser.navigate(steps.hrefOf('BBBBBBBBBBB'));
    steps.root.attributes['video-id'] = 'BBBBBBBBBBB';
    steps.update({});
    steps.update({ wideChild: 380 });
    assertFits(steps, 'the next video');
});

test('after it was confirmed: content that sticks out further is given its room', () => {
    for (const [from, to] of [[0, 18.4], [18.4, 30]]) {
        const context = openPage({ overhang: from });
        assertFits(context, 'before');
        context.update({ overhang: to });
        assertFits(context, `${from} -> ${to}`);
        assert.deepEqual(context.rechecks, ['started:wide-again:still-wide:document', 'ended:confirmed']);
        assert.equal(failures(context), 0);
        // It was too wide until it had settled; then the next frame that is painted fits.
        const fixed = context.paints.findIndex(({ excess }) => excess === 0);
        assert.ok(context.paints.every(({ isApplied, excess, lost }, index) =>
            isApplied && !lost && (index < fixed ? excess === context.paints[0].excess : excess === 0)), 'no other state is seen');
        assertQuiet(context, `${from} -> ${to}`);
        context.feature.destroy();
        assert.deepEqual(context.primary.attributes, {}, 'the original values are still known');
    }
});

test('overflow that does not come from the column changes nothing', () => {
    const cases = {
        elsewhere: { detachedWide: 460 },
        'elsewhere, and further out than the content': { overhang: 30, detachedWide: 460 },
        'the watch page cuts it off': { overhang: 30, watchOverflow: 'hidden', detachedWide: 460 }
    };
    for (const [name, change] of Object.entries(cases)) {
        const context = openPage();
        const { writes } = context.primary;
        context.update(change);
        assert.ok(context.isApplied() && context.excess() > 0, name);
        assert.equal(context.primary.writes, writes, name);
        assert.deepEqual(context.rechecks, ['ignored:wide-again:not-from-column'], name);
        assertQuiet(context, name);
    }
    const told = openPage({ overhang: 0 });
    for (let i = 0; i < 5; i += 1) told.update({ detachedWide: 460, overhang: 5 + i * 2 });
    assert.equal(told.rechecks.length, 1, 'told once while it stays as wide');
    // Once that is gone, what is left is the column's.
    const both = openPage();
    both.update({ overhang: 30, detachedWide: 460 });
    both.update({ detachedWide: 0 });
    assertFits(both, 'only the content');
});

test('no setting has room for it any more: the former one stays, once, and is replaced when one has', () => {
    const context = openPage();
    const style = context.primary.attributes.style;
    context.update({ overhang: 60 });
    assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
    assert.equal(context.primary.attributes.style, style);
    assert.ok(context.paints.every(({ isApplied }) => isApplied), 'never taken away in between');
    assert.ok(context.excess() < 60, 'less than without any correction');
    assert.deepEqual(context.rechecks.slice(0, 2), ['started:wide-again:still-wide:document', 'ended:kept:still-wide:document']);
    assertQuiet({ ...context, rechecks: context.rechecks }, 'known not to fit');
    context.update({ overhang: 66 });
    assert.equal(context.rechecks.filter((step) => step.startsWith('started')).length, 2, 'compared again, once');
    assertQuiet(context, 'even less room');
    assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
    context.update({ overhang: 25 });
    assertFits(context, 'there is room again');
});

test('controls that appear or move out of reach after the choice', () => {
    // half of the gutters leaves the row 381 wide; without any it has 411
    const late = openPage({ overhang: 0 }, null);
    assertFits(late, 'before the row has buttons');
    Object.assign(late.row, { end: 437 });
    addControl(late.row.element, late.details, late.row);
    late.update({});
    assertFits(late, 'a row that is created late');
    assert.equal(late.rechecks[0].split(':')[1], 'controls-out-of-reach');
    assert.equal(late.adapter.read().column.controls.unreachable.length, 0);

    const changed = openPage({ overhang: 0 });
    changed.update({}, { end: 437 });
    assertFits(changed, 'a row that has grown');
    assert.equal(changed.adapter.read().column.controls.unreachable.length, 0);

    // Reachable without the correction only: that is worth more than the width.
    const none = openPage({ overhang: 0 });
    none.update({}, { end: 445 });
    assert.deepEqual(none.primary.attributes, {});
    assert.deepEqual(none.events.slice(-2), ['RELEASED:controls-lost', 'STOPPED:failed-here-before']);
    none.update({}, { end: 360 });
    assertFits(none, 'and back again');
});

test('a row that the user scrolls, and controls that were always out of reach, are no reason', () => {
    const context = openPage();
    const { writes } = context.primary;
    context.update({}, { scrolled: 400 });
    context.update({}, { scrolled: 0 });
    assert.equal(context.primary.writes, writes);
    assert.deepEqual(context.rechecks, []);
    // It is out of reach with and without the correction: looked at once.
    const beyond = openPage({ overhang: 0 }, null);
    Object.assign(beyond.row, { end: 700 });
    addControl(beyond.row.element, beyond.details, beyond.row);
    beyond.update({});
    assertFits(beyond, 'not the fault of the correction');
    assertQuiet(beyond, 'a control beyond every width');
    beyond.update({}, { end: 720 });
    assert.equal(beyond.rechecks.length, 2, 'further out is not worse');
});

test('interruptions while the page is loading do not use up the tries', () => {
    const interrupt = {
        'the page still names the previous video': (context) => {
            context.root.attributes['video-id'] = 'BBBBBBBBBBB';
            context.change({});
            context.browser.runFrame(); // also before it has been judged
            context.settle();
            context.root.attributes['video-id'] = 'AAAAAAAAAAA';
        },
        'another column for a while': (context) => {
            const other = context.columns.append(new FakeElement('div', { id: 'secondary', rect: [56, 420, 200, 900] }));
            context.change({});
            context.wait();
            other.detach();
        }
    };
    for (const [name, run] of Object.entries(interrupt)) {
        for (const isJudged of [true, false]) {
            const context = createColumnPage();
            for (let i = 0; i < 4; i += 1) {
                context.settle();
                context.browser.runTimers();
                if (isJudged) context.settle();
                else context.browser.runFrame();
                assert.ok(context.isApplied(), `${name}: ${i}`);
                run(context);
                context.change({});
            }
            context.wait();
            assertFits(context, name);
        }
    }
});

test('the order in which a page is built does not matter', () => {
    const steps = {
        content: { need: CONTENT.need }, player: { isPlayerOutside: true }, overhang: { overhang: 18.4 }, row: null
    };
    const orders = (names) => (names.length < 2 ? [names]
        : names.flatMap((name) => orders(names.filter((other) => other !== name)).map((rest) => [name, ...rest])));
    for (const order of orders(Object.keys(steps))) {
        for (const isSlow of [true, false]) {
            const context = createColumnPage();
            const row = { end: 360 };
            for (const name of order) {
                if (isSlow) context.wait();
                else context.settle();
                if (name === 'row') addControl(context.details, context.details, row);
                context.change(steps[name] ?? {});
            }
            context.wait();
            assertFits(context, `${order} ${isSlow}`);
        }
    }
});

test('one video after another: nothing is carried over, and old content does not decide', () => {
    const context = openPage({}, 445);
    const ends = [360, 445, 437, 445, 360];
    ends.forEach((end, index) => {
        const id = String(index).repeat(11);
        context.browser.navigate(context.hrefOf(id));
        context.wait();
        assert.deepEqual(context.primary.attributes, {}, 'the previous video is still shown');
        // The page names the new video first and replaces its content later.
        context.root.attributes['video-id'] = id;
        context.update({});
        context.update({ overhang: end === 360 ? 18.4 : 0 }, { end });
        if (end === 445) assert.deepEqual(context.primary.attributes, {});
        else assertFits(context, id);
    });
});

test('parts of the page that are replaced after a failure', () => {
    const context = openPage({}, 445);
    context.row.button.detach();
    context.row.end = 360;
    addControl(context.row.element, context.details, context.row);
    context.update({});
    assertFits(context, 'another button');
});

test('a page that reacts to every choice comes to rest', () => {
    // Too wide a while after each time it was corrected, and fine without it.
    const context = createColumnPage();
    for (let i = 0; i < 60; i += 1) {
        context.wait();
        context.change({ playerMin: context.isApplied() ? 430 : 0 });
    }
    context.wait();
    assert.ok(failures(context) <= 9, String(failures(context)));
    const { writes } = context.primary;
    for (let i = 0; i < 10; i += 1) {
        context.change({ playerMin: context.isApplied() ? 430 : 0 });
        context.wait();
    }
    assert.equal(context.primary.writes, writes);

    // Needs another setting each time.
    const growing = openPage({ overhang: 0 });
    for (let i = 0; i < 20; i += 1) growing.update({ overhang: i % 2 ? 18.4 : 0 }, { end: i % 2 ? 360 : 437 });
    const started = growing.rechecks.filter((step) => step.startsWith('started')).length;
    assert.equal(started, 8);
    assert.deepEqual(growing.events.slice(-2), ['RELEASED:controls-out-of-reach', 'STOPPED:failed-here-before'],
        'no control stays out of reach when there are no more choices');
    // Too wide is no better: without a comparison nothing tells whether it helps.
    const wide = openPage({ overhang: 0 });
    for (let i = 0; i < 8; i += 1) wide.update({ overhang: i % 2 ? 18.4 : 0 }, { end: i % 2 ? 360 : 437 });
    wide.update({ overhang: 30 });
    assert.deepEqual(wide.events.slice(-2), ['RELEASED:wide-again', 'STOPPED:failed-here-before']);
    assert.deepEqual(wide.primary.attributes, {});
    assertQuiet(wide, 'at the limit');

    // Another column a while after each time it was corrected.
    const slow = createColumnPage();
    let other = null;
    for (let i = 0; i < 80; i += 1) {
        slow.settle();
        slow.browser.runTimers();
        slow.settle();
        if (slow.isApplied() && !other) {
            other = slow.columns.append(new FakeElement('div', { id: 'secondary', rect: [56, 420, 200, 900] }));
            slow.change({});
            slow.wait();
        } else if (other) {
            other.detach();
            other = null;
            slow.change({});
        }
    }
    assert.equal(slow.events.at(-1), 'STOPPED:did-not-last');
    assertQuiet(growing, 'at the end');
});

test('leaving while another choice is being made restores the column', () => {
    for (const leave of [
        ({ browser, document }) => browser.setFullscreen(document),
        ({ window }) => window.emit('pagehide'),
        ({ feature }) => feature.destroy(),
        ({ browser, hrefOf }) => browser.navigate(hrefOf('BBBBBBBBBBB'))
    ]) {
        const context = openPage();
        const observers = context.browser.observers.resize.size;
        context.change({ overhang: 30 });
        context.settle();
        context.browser.runTimers();
        context.browser.runFrame();
        assert.equal(context.browser.observers.resize.size, observers + 1, 'waits for the page');
        leave(context);
        assert.deepEqual(context.primary.attributes, {});
        assert.equal(context.rechecks.at(-1).split(':')[0], 'ended');
        assert.ok(context.browser.observers.resize.size <= observers);
        const retry = openPage({}, 445);
        retry.row.end = 360;
        retry.change({});
        retry.settle();
        retry.browser.runTimers();
        retry.browser.runFrame();
        assert.ok(retry.isApplied(), 'not judged yet');
        leave(retry);
        assert.deepEqual(retry.primary.attributes, {});
        assert.deepEqual(retry.rechecks.map((step) => step.split(':')[0]), ['started', 'ended']);
    }
});

test('a choice that the page answers at once by needing more is not painted', () => {
    let isAnswering = false;
    const context = openPage({ adapt: ({ padding }, css) => {
        if (isAnswering && padding[1] > 20) css.overhang = 60;
    } });
    const style = context.primary.attributes.style;
    isAnswering = true;
    context.update({ overhang: 30 });
    assert.equal(context.primary.attributes.style, style);
    assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
    assert.ok(context.paints.filter(({ isApplied }) => !isApplied).length <= 1, 'at most one frame without any');
    assert.equal(new Set(context.paints.filter(({ isApplied }) => isApplied).map(({ excess }) => excess)).size <= 2, true);
    assertQuiet(context, 'afterwards');
});

test('what is watched: the controls with the boxes around them, and the header', () => {
    const context = openPage();
    const watched = [...context.browser.observers.resize].flatMap(({ targets }) => [...targets.keys()]);
    for (const element of [context.row.element, context.row.button, context.masthead]) assert.ok(watched.includes(element));
    const { isRelevantMutation } = context.adapter;
    const record = (target, node) => ({ type: 'childList', target, addedNodes: [node], removedNodes: [] });
    const button = new FakeElement('button');
    assert.equal(isRelevantMutation(record(context.row.element, button)), true);
    assert.equal(isRelevantMutation(record(context.row.element, new FakeElement('span'))), false, 'a text that changes');
    assert.equal(isRelevantMutation(record(context.columns, button)), false, 'elsewhere');
    const beside = context.row.element.append(new FakeElement('span'));
    context.update({});
    assert.ok([...context.browser.observers.resize].some(({ targets }) => targets.has(beside)), 'what can push a control');
    // The product does not read the column.
    const product = createColumnPage({ connect: false, readsColumn: false });
    const targets = [...product.browser.observers.resize].flatMap((observer) => [...observer.targets.keys()]);
    assert.ok(!targets.includes(product.masthead));
    assert.equal(product.adapter.isRelevantMutation(record(product.details, button)), false);
});

test('the width copy tells why it was chosen again, what had failed and how it ended', () => {
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    let uncorrected = null;
    let context = null;
    context = openPage({}, 445, {
        trace: true, playlist: true,
        onRecheck: diagnostics.recordRecheck,
        onStage(stage, snapshot, verdict, setting) {
            if (stage === 'before') uncorrected = snapshot;
            if (verdict === 'controls-lost') {
                const ids = findLostControls(uncorrected, snapshot);
                diagnostics.recordLostControls(setting, ids, uncorrected.column.controls.boxes,
                    snapshot.column.controls.boxes, { status: 'MEASURED', rows: ids.map((id) => ({ id, label: 'button', around: [], width: 60, relation: null })) });
            }
            diagnostics.recordColumnStage(stage, snapshot, verdict, { fixed: [], clipped: [] }, setting);
        }
    });
    const read = () => {
        const text = diagnostics.exportCompact('width', { build: 'P2-2-R4-0123456789', boot: 'STARTED' });
        assert.ok(text.length <= LIMIT, String(text.length));
        assert.doesNotMatch(text, /AAAA|PLx|youtube\.com/);
        return JSON.parse(text);
    };
    assert.equal(read().rechecks, undefined);
    assert.ok(read().lostControls.controls.length);
    context.update({}, { end: 360 });
    context.update({ overhang: 30 });
    context.update({ detachedWide: 460 });
    const copy = read();
    const at = (name) => copy.rechecks.map((row) => row[copy.recheckColumns.indexOf(name)]);
    assert.deepEqual(at('trigger'), ['fewer-controls-beyond', 'wide-again', 'wide-again']);
    assert.deepEqual(at('previous'), ['controls-lost', 'still-wide:document', null]);
    assert.deepEqual(at('result'), ['confirmed', 'confirmed', 'ignored:not-from-column']);
    assert.deepEqual(at('excess'), [26, 10, 49]);
    assert.deepEqual(at('excessAfter'), [0, 0, null]);
    assert.deepEqual(copy.recheckCounts, { started: 2, ignored: 1 });
    assert.equal(copy.lostControls.isEarlier, true, 'why it had failed is still there');
    for (let i = 0; i < 12; i += 1) context.update({ detachedWide: 470 + i });
    assert.equal(read().rechecks.length, 6, 'the latest');
    // It fails once more: only what is out of reach now, and the settings of this time.
    context.update({ detachedWide: 0, overhang: 18.4 }, { end: 445 });
    const failed = read();
    assert.equal(failed.lostControls.isEarlier, undefined);
    assert.equal(failed.lostControls.controls.length, 1);
    assert.ok(failed.lostControls.moves.length <= 5);
    assert.equal(failed.rechecks.at(-1)[failed.recheckColumns.indexOf('result')], 'controls-lost');
    assert.ok(failed.attempts.length >= 3 && failed.attempts.every((row) => row[2] !== 'OK'), JSON.stringify(failed.attempts));
});

// --- a setting that stays although the page is too wide ---

const uncorrectedExcess = (css) => {
    const page = createColumnPage({ connect: false, setup: (parts) => Object.assign(parts.css, css) });
    page.wait();
    return page.excess();
};

test('a setting that is not better than nothing does not stay', () => {
    const cases = {
        'wide content': [{ wideChild: 450 }, 31],
        'content that reacts to the width': [{ overhang: (width) => (width < 410 ? 60 : 18) }, 26],
        'just as wide': [{ overhang: (width) => (width < 420 ? 50 : 34) }, 42],
        'one pixel better': [{ overhang: (width) => (width < 420 ? 50 : 35) }, 43]
    };
    for (const [name, [change, without]] of Object.entries(cases)) {
        const context = openPage({ ...FIXED });
        assertFits(context, name);
        context.update(change);
        assert.equal(context.excess(), without, name);
        assert.deepEqual(context.primary.attributes, {}, name);
        assert.deepEqual(context.events.slice(-2), ['RELEASED:not-better:document', 'STOPPED:failed-here-before'], name);
        assert.equal(context.rechecks.at(-1), 'ended:not-better:document');
        assertQuiet(context, name);
        context.update({ wideChild: 0, overhang: 0 });
        assertFits(context, `${name}: once there is room`);
    }
    const better = openPage({ ...FIXED });
    better.update({ overhang: (width) => (width < 420 ? 50 : 36) });
    assert.equal(better.events.at(-1), 'APPLIED:kept-too-wide', 'two pixels better');
    assert.equal(better.excess(), 42);
});

test('it is compared again whenever the content changes, and never stays while it is worse', () => {
    const context = openPage();
    for (const overhang of [60, 70, 55, 90]) {
        context.update({ overhang });
        assert.equal(context.events.at(-1), 'APPLIED:kept-too-wide');
        assert.ok(context.excess() < uncorrectedExcess({ ...CONTENT, overhang }) - 1, String(overhang));
        assertQuiet(context, String(overhang));
    }
    context.update({ overhang: (width) => (width < 420 ? 100 : 18) });
    assert.deepEqual(context.primary.attributes, {});
    assert.equal(context.events.at(-2), 'RELEASED:not-better:document');
    // Less than before, but still worse than nothing.
    const less = openPage();
    less.update({ overhang: 90 });
    assert.equal(less.events.at(-1), 'APPLIED:kept-too-wide');
    less.update({ overhang: (width) => (width < 420 ? 60 : 18) });
    assert.deepEqual(less.primary.attributes, {});
});

test('content that changes between the choice and its check is compared as it is then', () => {
    const context = openPage();
    context.change({ overhang: 25 });
    context.settle();
    context.browser.runTimers();
    context.settle();
    assert.equal(context.events.at(-1), 'CHANGED:wide-again', 'not confirmed yet');
    // The reading from before this change says 33 without the correction, now it is 26.
    context.update({ overhang: (width) => (width < 420 ? 50 : 18) });
    assert.deepEqual(context.primary.attributes, {}, context.events.join(' '));
    assert.equal(context.excess(), 26);
});

test('what cannot be compared does not stay', () => {
    const page = ({ width = 411, height = 757, document, watchRoot, container = 411 }) => ({
        clientViewport: { width, height }, scroll: { x: 0 },
        column: { isSingle: true, isScreenPortrait: true, container: { left: 0, width: container } },
        overflow: { document: { overflowX: document }, watchRoot: { overflowX: watchRoot } }
    });
    const compare = (before, after, failure = 'still-wide:document') =>
        findKeepBlock(failure, page(before), page({ document: 20, watchRoot: 20, ...after }));
    assert.equal(compare({ document: 30, watchRoot: 30 }), null);
    assert.equal(compare({ document: 21, watchRoot: 30 }), 'not-better:document');
    assert.equal(compare({ document: 30, watchRoot: 20 }), null, 'the watch page may stay as it is');
    assert.equal(compare({ document: 30, watchRoot: 19 }), 'worse:watchRoot');
    assert.equal(compare({ document: NaN, watchRoot: 30 }), 'not-better:document');
    assert.equal(compare({ document: 30, watchRoot: NaN }), 'worse:watchRoot');
    assert.equal(compare({ document: 30, watchRoot: 30, width: 420 }), 'not-comparable');
    assert.equal(compare({ document: 30, watchRoot: 30, container: 0 }), 'not-comparable');
    assert.equal(compare({ document: 30, watchRoot: 30 }, {}, 'controls-lost'), 'controls-lost');

    // The page cannot be read while the former setting is undone for the comparison.
    const context = openPage();
    const { read } = context.adapter;
    let undone = 0;
    context.adapter.read = () => {
        if (!context.isApplied() && (undone += 1) === 2) throw new Error('gone');
        return read();
    };
    context.update({ overhang: 60 });
    assert.ok(context.events.includes('RELEASED:unreadable'), context.events.join(' '));
    assert.deepEqual(context.primary.attributes, {});
});

test('an independent excess does not take a good correction away, also when it is chosen again', () => {
    const context = openPage({ overhang: 0 });
    context.update({ detachedWide: 460 });
    context.update({}, { end: 437 });
    assert.equal(context.events.at(-1), 'APPLIED:confirmed', context.events.join(' '));
    assert.equal(context.adapter.read().column.controls.unreachable.length, 0);
    assertQuiet(context, 'with the independent excess');
    context.update({ detachedWide: 0 });
    assertFits(context, 'without it');

    const kept = openPage();
    kept.update({ overhang: 60 });
    const { writes } = kept.primary;
    kept.update({ detachedWide: 520 });
    kept.update({ detachedWide: 540 });
    kept.update({ detachedWide: 0 });
    assert.equal(kept.primary.writes, writes, 'only the independent part has changed');
    assert.equal(kept.events.at(-1), 'APPLIED:kept-too-wide');
    // The column's own part changes, and the other one hides whether it still helps.
    kept.update({ detachedWide: 540, overhang: 90 });
    assert.equal(kept.events.at(-2), 'RELEASED:not-better:document');

    // Before the first choice was confirmed nothing shows that it had been fine.
    const early = createColumnPage({ setup: ({ css }) => Object.assign(css, STICKING_OUT) });
    early.settle();
    early.browser.runTimers();
    early.settle();
    early.change({ detachedWide: 460 });
    early.wait();
    assert.deepEqual(early.primary.attributes, {});
});

// --- controls, one by one ---

// ends: where the buttons of one row end. shift: how far they are moved to the left by
// scrolling or by a transform.
function openRow(ends, content = {}) {
    const state = { ends, scroll: 0, moved: 0, buttons: [] };
    const context = createColumnPage({ setup({ css, details }) {
        Object.assign(css, STICKING_OUT, content);
        const row = details.append(new FakeElement('div', { id: 'actions' }));
        const list = row.append(new FakeElement('div'));
        Object.defineProperty(row, 'computed', { get: () => ({ overflowX: 'hidden' }) });
        Object.defineProperty(list, 'computed', { get: () => ({
            overflowX: 'visible', transform: state.is3d ? `matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ${-state.moved}, 0, 0, 1)`
                : state.moved ? `matrix(1, 0, 0, 1, ${-state.moved}, 0)` : 'none'
        }) });
        Object.defineProperty(row, 'scrollLeft', { get: () => state.scroll });
        [row, list].forEach((box) => Object.defineProperty(box, 'rect', { get: () => details.rect }));
        state.add = (index) => {
            const button = list.append(new FakeElement('button'));
            Object.defineProperty(button, 'rect', {
                get: () => [300, details.rect[1] + state.ends[index] - 60 - state.scroll - state.moved, 60, 36]
            });
            state.buttons[index] = button;
        };
        ends.forEach((_, index) => state.add(index));
    } });
    context.wait();
    const update = (next, css = {}) => {
        Object.assign(state, next);
        context.change(css);
        context.wait();
    };
    const rebuild = (next) => {
        state.buttons.forEach((button) => button.detach());
        state.buttons = [];
        state.ends = next;
        next.forEach((_, index) => state.add(index));
        update({});
    };
    const lost = () => context.adapter.read().column.controls.unreachable.length;
    return Object.assign(context, { state, update, rebuild, lost });
}

test('one control comes into reach while another one is lost', () => {
    const context = openRow([360, 490]);
    assertFits(context, 'before');
    assert.equal(context.lost(), 1);
    context.update({ ends: [437, 360] });
    assert.equal(context.rechecks[0], 'started:controls-out-of-reach:controls-lost');
    assert.deepEqual(context.primary.attributes, {}, 'both can be used only without it');
    assert.equal(context.lost(), 0);
    context.update({ ends: [360, 360] });
    assertFits(context, 'and back again');

    // Another setting keeps it in reach.
    const other = openRow([360, 490], { overhang: 0 });
    other.update({ ends: [437, 360] });
    assertFits(other, 'without gutters');
    assert.equal(other.lost(), 0);
});

test('a control that has come into reach since is protected from then on', () => {
    const context = openRow([360, 490], { overhang: 0 });
    context.update({ ends: [360, 360] });
    assert.deepEqual(context.rechecks, []);
    context.update({ ends: [360, 437] });
    assertFits(context, 'chosen again');
    assert.equal(context.lost(), 0);
});

test('a control that is cut off because the row has become narrower', () => {
    const context = openRow([400], { overhang: 0, need: () => 0 });
    assertFits(context, 'in reach');
    const { places } = context.adapter.read().column.controls;
    assert.equal(Object.keys(places).length, 1);
    context.update({}, { width: 385 });
    assert.equal(context.lost(), 0, context.events.join(' '));
});

test('scrolling a row is no reason, in either direction and by either means', () => {
    for (const [means, is3d] of [['scroll'], ['moved'], ['moved', true]]) {
        const context = openRow([200, 360, 490]);
        context.state.is3d = is3d;
        const { writes } = context.primary;
        // Back and forth, also beyond where the row was when it was confirmed.
        for (const distance of [120, 300, 120, 0, 500, 0]) context.update({ [means]: distance });
        assert.equal(context.primary.writes, writes, means);
        assert.deepEqual(context.rechecks, [], means);
        // Confirmed while it was scrolled, and scrolled back afterwards.
        const scrolled = openRow([200, 360, 490], { height: 330 });
        scrolled.state.is3d = is3d;
        scrolled.browser.setFullscreen(scrolled.document);
        scrolled.state[means] = 120;
        scrolled.browser.setFullscreen(null);
        scrolled.wait();
        assertFits(scrolled, means);
        scrolled.update({ [means]: 0 });
        assert.equal(scrolled.lost(), 1);
        assert.deepEqual(scrolled.rechecks, [], `${means}: back to the start`);
        // Scrolling does not hide a change of the layout.
        scrolled.update({ [means]: 10, ends: [200, 460, 490] });
        assert.equal(scrolled.rechecks.length > 0, true, `${means}: moved out of reach as well`);
        // Lost while it was scrolled away, and noticed when it is scrolled back.
        const away = openRow([200, 360], { overhang: 0 });
        away.state.is3d = is3d;
        away.update({ [means]: 500 });
        away.update({ ends: [200, 437] });
        away.update({ [means]: 0 });
        assert.equal(away.lost(), 0, `${means}: ${away.rechecks.join(' ')}`);
        // One that is added while the row is scrolled.
        const added = openRow([200, 360]);
        added.state.is3d = is3d;
        added.update({ [means]: 300 });
        added.rebuild([210, 360]);
        assert.deepEqual(added.rechecks, [], `${means}: a new one`);
        // What is scrolled away does not make a loss on the other side look known.
        added.rebuild([210, 300 + 437]);
        assert.equal(added.rechecks[0]?.split(':')[1], 'controls-out-of-reach', `${means}: a new one that is lost`);
        // The same place, seen from another position of the row.
        const same = openRow([200, 490]);
        same.state.is3d = is3d;
        same.state[means] = 50;
        same.rebuild([200, 490]);
        same.update({ ends: [201, 490] });
        assert.deepEqual(same.rechecks, [], `${means}: replaced while scrolled`);
    }
});

test('nodes that are replaced are not mistaken for lost controls, nor do they hide one', () => {
    const context = openRow([360, 490]);
    const { writes } = context.primary;
    for (let i = 0; i < 12; i += 1) context.rebuild([340 + i, 490 + i % 3]);
    assert.equal(context.primary.writes, writes, 'the same places, or further out');
    assert.deepEqual(context.rechecks, []);
    // Nearer than any before, once: known from then on.
    for (let i = 0; i < 12; i += 1) context.rebuild([340 + i, 480 + i % 3]);
    assertFits(context, 'it is out of reach without the correction as well');
    assert.equal(context.rechecks.filter((step) => step.startsWith('started')).length, 1);
    context.rechecks.length = 0;
    context.rebuild([437, 360]);
    assert.equal(context.rechecks[0].split(':')[1], 'controls-out-of-reach');
    assert.deepEqual(context.primary.attributes, {});
    assert.equal(context.lost(), 0);
});

test('without choices left a swapped control still counts more than the width', () => {
    const context = openRow([360, 490], { overhang: 0 });
    for (let i = 0; i < 12 && context.isApplied(); i += 1) {
        context.update({ ends: i % 2 ? [360, 490] : [437, 360] }, { overhang: i % 2 ? 18.4 : 0 });
        assert.ok(!context.isApplied() || context.lost() === (i % 2 ? 1 : 0), `${i}: ${context.events.join(' ')}`);
    }
    assert.deepEqual(context.events.slice(-2), ['RELEASED:controls-out-of-reach', 'STOPPED:failed-here-before']);
    assert.equal(context.rechecks.filter((step) => step.startsWith('started')).length, 8);
    const { writes } = context.primary;
    for (let i = 0; i < 6; i += 1) context.update({ ends: i % 2 ? [360, 490] : [437, 360] });
    assert.equal(context.primary.writes, writes, 'it has an end');
});
