const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createDiagnostics } = require('../src/diagnostics.js');
const { LIMIT } = require('../src/compact-export.js');
const { FakeElement } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');
const { SETTINGS, describeStart, findLostControls } = require('../src/watch-column-policy.js');

const source = (name) => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const applied = (options) => {
    const context = createColumnPage(options);
    context.wait();
    assert.ok(context.isApplied(), context.events.join(' '));
    return context;
};
const assertClean = (context, message) => {
    assert.deepEqual(context.primary.attributes, {}, message);
    assert.equal(context.controller.appliedCount(), 0, message);
};

test('the fixture lays the page out as measured on the device', () => {
    const context = createColumnPage({ connect: false });
    context.wait();
    assert.deepEqual(context.edges(context.primary), [-7.6, 435]); // device: -7.6 to 435.1
    assert.deepEqual(context.edges(context.chat), [-7.6, 419]);
    assert.equal(context.layout().scrollWidth, 435);
    assert.equal(context.window.innerWidth, 435);
});

test('the minimum width and the gutters are lowered once, and the page fits', () => {
    const context = createColumnPage();
    context.settle();
    assert.equal(context.isApplied(), false, 'not before the layout has settled');
    context.wait();
    assert.equal(context.excess(), 0);
    assert.deepEqual(context.edges(context.primary), [8, 411.4], 'margin and padding are taken off once');
    for (const element of [context.player, context.video, context.details, context.chat]) {
        assert.deepEqual(context.edges(element), [8, 403.4], 'the same distance on both sides');
    }
    assert.deepEqual(context.primary.attributes, {
        'data-ynv-column-fit': 'active',
        style: '--ynv-column-min: 395.4px; --ynv-column-margin-left: 8px; --ynv-column-margin-right: 0px; ' +
            '--ynv-column-padding-left: 0px; --ynv-column-padding-right: 8px;'
    });
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
    assert.deepEqual(context.stages, [['before', 24, null], ['after', 0, null]]);
});

// device: the details need 438.7px in the column as it was, and 400.4px in the
// corrected one; the player is laid out outside of the column.
const DEVICE_CONTENT = { need: (width) => (width > 420 ? width + 12 : 400.4), isPlayerOutside: true };

test('device: content that is a little wider than the column fits once the gutters are smaller', () => {
    const contents = {
        responsive: DEVICE_CONTENT,
        fixed: { wideChild: 400 },
        overhang: { ...DEVICE_CONTENT, overhang: 16 } // as wide as the original right gutter
    };
    for (const [name, content] of Object.entries(contents)) {
        const context = createColumnPage({ setup: ({ css }) => Object.assign(css, content) });
        const player = context.edges(context.player);
        context.wait();
        assert.equal(context.excess(), 0, `${name}: ${context.events.join(' ')}`);
        assert.equal(context.events.at(-1), 'APPLIED:confirmed', name);
        if (content.isPlayerOutside) assert.deepEqual(context.edges(context.player), player, 'the player does not move');
    }
});

test('the choice is made before anything is painted, and written once', () => {
    const context = createColumnPage({ setup: ({ css }) => Object.assign(css, DEVICE_CONTENT, { overhang: 16 }) });
    context.settle();
    context.browser.runTimers();
    context.browser.runFrame(); // start: everything up to here is one task
    assert.deepEqual(context.edges(context.primary), [8, 411.4]);
    assert.equal(context.primary.style.getPropertyValue('--ynv-column-padding-right'), '16px', 'the right one is kept');
    context.wait();
    assert.equal(context.events.filter((event) => event.startsWith('CHANGED')).length, 0);
    assert.equal(context.stages.filter(([stage]) => stage === 'after').length, 1);
});

test('without any gutter as the last resort, wide content still fits', () => {
    const context = applied({ setup: ({ css }) => Object.assign(css, { wideChild: 410, isPlayerOutside: true }) });
    assert.equal(context.excess(), 0);
    assert.deepEqual(context.edges(context.primary), [0, 411.4]);
});

test('content that changes after the choice: chosen again at once, each setting at most once', () => {
    const run = (lateNeed) => {
        let isLate = false;
        const context = createColumnPage({ setup: ({ css }) => Object.assign(css, {
            isPlayerOutside: true, need: (width) => (isLate ? lateNeed(width) : 390)
        }) });
        context.settle();
        context.browser.runTimers();
        context.settle();
        assert.equal(context.events.at(-1), 'APPLIED:unconfirmed');
        isLate = true;
        context.paints.length = 0;
        context.wait();
        assert.deepEqual(context.paints.filter(({ isApplied, excess }) => excess !== (isApplied ? 0 : 24)), [],
            'not kept until the check is due');
        return context;
    };
    const fits = run((width) => (width < 400 ? 410 : 390));
    assert.deepEqual(fits.events.slice(-4), ['APPLIED:unconfirmed', 'CHANGED:still-wide:document',
        'APPLIED:unconfirmed', 'APPLIED:confirmed']);
    assert.deepEqual(fits.edges(fits.primary), [0, 411.4]);
    const none = run(() => 430);
    assertClean(none);
    assert.deepEqual(none.events.slice(-3), ['CHANGED:still-wide:document', 'RELEASED:still-wide:document',
        'STOPPED:failed-here-before']);
    const names = none.settings();
    assert.equal(new Set(names).size, names.length, 'none of them twice');
});

test('a setting that cannot be judged is undone in the same frame', () => {
    const reactions = {
        unreadable: ({ player }) => Object.defineProperty(player, 'rect', { get: () => null }),
        'not-single-column': ({ columns }) =>
            columns.append(new FakeElement('div', { id: 'secondary', rect: [56, 420, 200, 900] }))
    };
    for (const [reason, react] of Object.entries(reactions)) {
        const context = createColumnPage({ setup: (parts) => {
            let isDone = false;
            parts.css.adapt = ({ min }) => {
                if (isDone || min > 420) return;
                isDone = true;
                react(parts);
            };
        } });
        context.settle();
        context.browser.runTimers();
        context.frame();
        assertClean(context, reason);
        assert.deepEqual(context.stages.at(-1)[2], reason);
        context.wait();
        assertClean(context, reason);
        assert.deepEqual(context.paints.filter(({ isApplied }) => isApplied), []);
    }
});

test('leaving between writing a setting and judging it undoes it', () => {
    for (const leave of [
        ({ browser, document }) => browser.setFullscreen(document),
        ({ window }) => window.emit('pagehide'),
        ({ feature }) => feature.destroy()
    ]) {
        const context = createColumnPage();
        context.settle();
        context.browser.runTimers();
        context.browser.runFrame();
        assert.ok(context.isApplied(), 'written, not judged yet');
        const observers = context.browser.observers.resize.size;
        leave(context);
        assertClean(context);
        assert.ok(context.browser.observers.resize.size < observers, 'nothing is left waiting');
    }
});

test('reduced gutters are never reduced again', () => {
    const context = applied();
    for (const width of [400, 390, 411.4, 380, 411.4]) {
        context.change({ width });
        context.wait();
        assert.equal(context.edges(context.primary)[0], 8, String(width));
        assert.equal(context.excess(), 0);
    }
});

test('a control that would be out of reach afterwards is a failure', () => {
    assert.equal(applied({ setup: withRow(420) }).excess(), 0, 'partly cut off, but still in reach');
    const none = applied({ setup: withRow(440) });
    assert.deepEqual(none.edges(none.primary), [0, 411.4], 'in reach only without gutters');
    const context = createColumnPage({ setup: withRow(445) });
    context.wait();
    assertClean(context);
    assert.ok(context.events.includes('RELEASED:controls-lost'), context.events.join(' '));
});

// A row that cuts off what does not fit, with a last button at its end.
const withRow = (rowWidth, width = 60) => ({ css, details }) => {
    css.isPlayerOutside = true;
    const row = details.append(new FakeElement('div', { id: 'actions' }));
    row.computed = { overflowX: 'hidden' };
    const live = (element, read) => Object.defineProperty(element, 'rect', { get: read });
    live(row, () => details.rect);
    const last = row.append(new FakeElement('button'));
    live(last, () => [300, details.rect[1] + rowWidth - width, width, 36]);
};
const withCss = (values) => ({ css }) => Object.assign(css, values);
// The row of the device: it drops items for the width it was told last.
const ADAPTING = () => {
    let need = 438.7;
    return { isPlayerOutside: true, need: () => need, adapt: ({ innerWidth }) => { need = innerWidth > 420 ? 438.7 : 400.4; } };
};

test('no frame ever shows a setting that does not fit, and the page is back as it was', () => {
    const cases = {
        'controls-lost': withRow(445),
        'still-wide:document': withCss({ wideChild: 430, isPlayerOutside: true }),
        'still-wide:document ': withCss({ detachedWide: 416 }),
        'outside:player': withCss({ playerMin: 240 * 16 / 9 }),
        'outside:column': withCss({ ruleWorks: false })
    };
    for (const [name, setup] of Object.entries(cases)) {
        const reason = name.trim();
        const context = createColumnPage({ setup });
        context.wait();
        assert.ok(context.paints.length > 1);
        assert.deepEqual(context.paints.filter(({ isApplied, excess, lost }) => isApplied || excess !== 24 || lost), [], name);
        assertClean(context, name);
        assert.deepEqual(context.events.slice(-2), [`RELEASED:${reason}`, 'STOPPED:failed-here-before']);
        assert.ok(!context.events.some((event) => event.startsWith('APPLIED')), 'it never counted as applied');
    }
});

test('a setting that fits is the first change that is painted', () => {
    const cases = {
        fixed: withCss({ wideChild: 400 }),
        'fixed and overhang': withCss({ wideChild: 400, overhang: 16 }),
        'without gutters': withCss({ wideChild: 410, isPlayerOutside: true }),
        'only without gutters in reach': withRow(440),
        // The page adapts between layout and painting.
        adapting: withCss(ADAPTING()),
        'adapting and overhang': withCss({ ...ADAPTING(), overhang: 16 })
    };
    for (const [name, setup] of Object.entries(cases)) {
        const context = applied({ setup });
        assert.equal(context.events.at(-1), 'APPLIED:confirmed', name);
        assert.deepEqual(context.paints.filter(({ isApplied, excess, lost }) => excess !== (isApplied ? 0 : 24) || lost), [], name);
        const first = context.paints.findIndex(({ isApplied }) => isApplied);
        assert.ok(context.paints.slice(first).every(({ isApplied }) => isApplied), `${name}: no flicker`);
    }
});

// device: a box that is positioned at the end of the button row and is wider
// than the row leaves for it. It moves with the right edge of the column.
const STICKING_OUT = { ...DEVICE_CONTENT, overhang: 18.4 };
const isOriginalOrFitting = (width) => ({ isApplied, excess, lost }) =>
    lost === 0 && excess === (isApplied ? 0 : width - 411);

test('device: content that sticks out of the column and widens the page is given the room it needs', () => {
    const cases = {
        // the row fits by itself, the box beside it does not
        device: STICKING_OUT,
        'fixed row': { wideChild: 400, isPlayerOutside: true, overhang: 18 },
        adapting: { ...ADAPTING(), overhang: 18.4 },
        'uses the whole right side': { isPlayerOutside: true, overhang: 24 },
        'needs the left side as well': { isPlayerOutside: true, overhang: 30 },
        'other gutters': { margin: [10, 10], padding: [12, 8], isPlayerOutside: true, overhang: 25 }
    };
    for (const [name, content] of Object.entries(cases)) {
        const context = createColumnPage({ setup: withCss(content) });
        const { scrollWidth } = context.layout();
        assert.ok(scrollWidth > 435, `${name}: wider than the column itself (${scrollWidth})`);
        context.wait();
        assert.equal(context.events.at(-1), 'APPLIED:confirmed', `${name}: ${context.events.join(' ')}`);
        assert.equal(context.excess(), 0, name);
        assert.deepEqual(context.paints.filter((paint) => !isOriginalOrFitting(scrollWidth)(paint)), [], name);
        const { innerWidth } = context.layout();
        assert.ok(innerWidth >= 411.4 - 38, `${name}: the content keeps what the page meant it to have`);
        const { writes } = context.primary;
        for (let i = 0; i < 5; i += 1) {
            context.change({ scrollX: 0 });
            context.wait();
        }
        assert.equal(context.primary.writes, writes, `${name}: quiet`);
        context.feature.destroy();
        assertClean(context, name);
        assert.equal(context.layout().scrollWidth, scrollWidth, name);
    }
});

test('the room follows what sticks out, not a fixed number', () => {
    const rightGutter = (overhang) => {
        const context = applied({ setup: withCss({ isPlayerOutside: true, overhang }) });
        assert.equal(context.excess(), 0, String(overhang));
        return context.layout().padding[1];
    };
    for (const overhang of [18, 20, 22.5]) {
        const gutter = rightGutter(overhang);
        assert.ok(gutter >= overhang && gutter <= overhang + 2, `${overhang}: ${gutter}`);
    }
    // Gone, or only there, in the narrower column.
    const gone = applied({ setup: withCss({ isPlayerOutside: true, overhang: (width) => (width > 420 ? 18 : 0) }) });
    assert.deepEqual([gone.excess(), gone.layout().padding[1]], [0, 8], 'half is enough');
    const appears = applied({ setup: withCss({ isPlayerOutside: true, overhang: (width) => (width > 420 ? 0 : 20) }) });
    assert.equal(appears.excess(), 0);
    const grows = applied({ setup: withCss({ isPlayerOutside: true, overhang: (width) => (width > 420 ? 17 : 22) }) });
    assert.equal(grows.excess(), 0);
});

test('what sticks out counts only when it is the column that passes it on to the page', () => {
    const cases = {
        'independent': { detachedWide: 437 },
        'independent and further out': { overhang: 18, detachedWide: 460 },
        'cut off by the column': { overhang: 18, columnOverflow: 'hidden', detachedWide: 437 },
        'cut off by the watch page': { overhang: 18, watchOverflow: 'clip', detachedWide: 437 },
        'to the other side': { overhang: 18, direction: 'rtl' }
    };
    for (const [name, change] of Object.entries(cases)) {
        const context = createColumnPage({ setup: withCss(change) });
        context.wait();
        assert.equal(context.events.at(-1), 'BLOCKED:overflow-elsewhere', name);
        assert.equal(context.primary.writes, 0, name);
        assert.equal(context.startChecks.at(-1), 'overflow-elsewhere', name);
    }
    const scrolled = applied({ setup: withCss({ ...STICKING_OUT, scrollX: 20 }) });
    assert.equal(scrolled.excess(), 0);
    // Cut off by the column itself: the page is as wide as the column, as before.
    assert.equal(applied({ setup: withCss({ overhang: 18, columnOverflow: 'hidden' }) }).excess(), 0);
});

test('sticking out too far, or something independent as wide: nothing is painted, and not tried again', () => {
    const cases = {
        'too far': { isPlayerOutside: true, overhang: 60 },
        'fixed row that needs the room': { isPlayerOutside: true, wideChild: 413, overhang: 18 },
        'both': { overhang: 18, detachedWide: 437 }
    };
    for (const [name, change] of Object.entries(cases)) {
        const context = createColumnPage({ setup: withCss(change) });
        const { scrollWidth } = context.layout();
        context.wait();
        assertClean(context, name);
        assert.deepEqual(context.events.slice(-2), ['RELEASED:still-wide:document', 'STOPPED:failed-here-before'], name);
        assert.deepEqual(context.paints.filter(({ isApplied, excess }) => isApplied || excess !== scrollWidth - 411), [], name);
        const names = context.settings();
        assert.ok(new Set(names).size === names.length && names.length <= SETTINGS.length, names.join());
        const { writes } = context.primary;
        for (let i = 0; i < 5; i += 1) {
            context.change({ scrollX: i });
            context.wait();
        }
        assert.equal(context.primary.writes, writes, name);
    }
});

test('content that starts to stick out after the choice gets its room at once', () => {
    let isLate = false;
    const context = createColumnPage({ setup: withCss({ isPlayerOutside: true, overhang: () => (isLate ? 18 : 0) }) });
    context.settle();
    context.browser.runTimers();
    context.settle();
    assert.equal(context.events.at(-1), 'APPLIED:unconfirmed');
    isLate = true;
    context.paints.length = 0;
    context.wait();
    assert.equal(context.events.at(-1), 'APPLIED:confirmed', context.events.join(' '));
    assert.equal(context.excess(), 0);
    assert.deepEqual(context.paints.filter(({ isApplied, excess }) => isApplied && excess), []);
});

test('sticking out: turning, SPA and fullscreen', () => {
    const context = applied({ setup: withCss(STICKING_OUT) });
    for (let i = 0; i < 3; i += 1) {
        context.change(context.LANDSCAPE);
        context.wait();
        assertClean(context);
        context.change(context.PORTRAIT);
        context.wait();
        assert.equal(context.excess(), 0);
        context.browser.setFullscreen(context.document);
        context.wait();
        assertClean(context);
        context.browser.setFullscreen(null);
        context.wait();
        assert.equal(context.excess(), 0);
    }
    context.browser.navigate(context.hrefOf('BBBBBBBBBBB'));
    context.wait();
    assertClean(context);
});

test('a control is out of reach behind a box that cuts it off, and beyond the page', () => {
    const context = createColumnPage({ connect: false, setup: ({ details }) => {
        const add = (parent, left, overflowX, width = 60) => {
            const row = parent.append(new FakeElement('div', { rect: [300, 0, 200, 36] }));
            row.computed = { overflowX };
            row.append(new FakeElement('button', { rect: [300, left, width, 36] }));
        };
        add(details, 100, 'hidden');
        add(details, 180, 'hidden'); // middle at 210, the row ends at 200
        add(details, 180, 'visible');
        add(details, 390, 'visible'); // middle at 420, the page ends at 411
        add(details, 100, 'visible', 0);
    } });
    const { reachable, unreachable } = context.lifecycle.getCurrent().snapshot.column.controls;
    assert.deepEqual([reachable.length, unreachable.length], [2, 2]);
});

test('a control that is scrolled away later does not end a confirmed correction', () => {
    let left = 100;
    const context = applied({ setup: ({ details }) => {
        const button = details.append(new FakeElement('button'));
        Object.defineProperty(button, 'rect', { get: () => [300, left, 60, 36] });
    } });
    left = -200;
    context.change({});
    context.wait();
    assert.ok(context.isApplied());
});

test('normal video, live chat and playlist pages all fit', () => {
    for (const options of [{ chat: false }, { chat: true }, { chat: true, playlist: true }]) {
        assert.equal(applied(options).excess(), 0, JSON.stringify(options));
    }
});

test('the numbers of the device are not built in', () => {
    const cases = [
        { width: 360, screen: [360, 800] },
        { width: 390, minWidth: 500, margin: [10, 10], padding: [12, 8] },
        { boxSizing: 'border-box' },
        { isCentred: false },
        { isGrowing: false }
    ];
    for (const change of cases) {
        const context = applied({ setup: ({ css }) => Object.assign(css, change) });
        const [left, right] = context.edges(context.primary);
        assert.equal(context.excess(), 0, JSON.stringify(change));
        assert.equal(left, context.css.margin[0] / 2, JSON.stringify(change));
        assert.ok(Math.abs(right + context.css.margin[1] / 2 - context.css.width) < 0.1, 'the whole width is used');
    }
});

test('without the policy or the column reading nothing is written', () => {
    for (const options of [{ connect: false }, { readsColumn: false }]) {
        const context = createColumnPage(options);
        context.wait();
        assert.equal(context.primary.writes, 0);
        assert.equal(context.excess(), 24);
    }
});

test('pages that need no correction, or are unclear, are left alone', () => {
    const set = (next) => ({ css }) => Object.assign(css, next);
    const cases = {
        'no-overflow': set({ minWidth: 300 }),
        'constraint-fits': set({ minWidth: 300, detachedWide: 435 }),
        'constraint-not-active': ({ css, primary }) => {
            css.minWidth = 400;
            Object.defineProperty(primary, 'computed', { get: () => ({
                minWidth: '426px', marginLeft: '16px', marginRight: '0px', paddingLeft: '0px', paddingRight: '16px',
                borderLeftWidth: '0px', borderRightWidth: '0px', boxSizing: 'content-box'
            }) });
        },
        'overflow-elsewhere': set({ detachedWide: 460 }),
        'not-portrait': set({ width: 440, height: 300, screen: [915, 412] }),
        'not-single-column': ({ columns, css }) => {
            css.minWidth = 500;
            columns.append(new FakeElement('div', { id: 'secondary', rect: [56, 420, 200, 900] }));
        },
        'capability:column:MISSING': ({ columns }) => { columns.id = 'other'; },
        'capability:column:AMBIGUOUS': ({ columns }) =>
            columns.append(new FakeElement('div', { id: 'primary', rect: [56, 0, 400, 900] })),
        'capability:column:INVALID': ({ primary }) =>
            Object.defineProperty(primary, 'computed', { value: { marginLeft: 'auto' } }),
        'target-binding:MISMATCH': ({ root }) => { root.attributes['video-id'] = 'BBBBBBBBBBB'; }
    };
    for (const [reason, setup] of Object.entries(cases)) {
        const context = createColumnPage({ setup });
        context.wait();
        assert.equal(context.events.at(-1), `BLOCKED:${reason}`);
        assert.equal(context.primary.writes, 0, reason);
    }
    for (const setup of [set({ width: 1200, height: 800, screen: [1920, 1080] }), set({ minWidth: null })]) {
        const context = createColumnPage({ setup });
        context.wait();
        assert.equal(context.primary.writes, 0);
    }
});

test('the correction does not undo itself and becomes quiet', () => {
    const context = applied();
    const { writes } = context.primary;
    const measurements = context.measurements();
    for (let i = 0; i < 20; i += 1) {
        context.change({ scrollX: 0 });
        context.wait();
    }
    assert.equal(context.primary.writes, writes);
    assert.equal(context.measurements() - measurements, 20, 'one measurement per event, none by itself');
    assert.equal(context.events.filter((event) => event.startsWith('RELEASED')).length, 0);
});

test('a page scrolled sideways is judged by its own coordinates', () => {
    const context = applied({ setup: ({ css }) => { css.scrollX = 24; } });
    assert.equal(context.excess(), 0);
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
});

test('the on-screen keyboard does not count as turning the phone', () => {
    const context = applied();
    context.change({ height: 330 });
    context.wait();
    assert.ok(context.isApplied());
    assert.equal(context.events.filter((event) => event.startsWith('RELEASED')).length, 0);
});

test('turning the phone undoes it, and turning back applies it again', () => {
    const context = applied();
    for (let i = 0; i < 4; i += 1) {
        context.change(context.LANDSCAPE);
        context.settle();
        assertClean(context, `landscape ${i}`);
        if (i % 2) context.wait();
        context.change(context.PORTRAIT);
        context.wait();
        assert.equal(context.excess(), 0, `portrait ${i}`);
    }
    // Also when it is turned each time before the correction was confirmed.
    const early = createColumnPage();
    for (let i = 0; i < 4; i += 1) {
        early.settle();
        early.browser.runTimers();
        early.settle();
        assert.equal(early.events.at(-1), 'APPLIED:unconfirmed', String(i));
        early.change(early.LANDSCAPE);
        early.wait();
        early.change(early.PORTRAIT);
    }
    early.wait();
    assert.equal(early.events.at(-1), 'APPLIED:confirmed');
});

test('another width is followed, and a minimum that fits is given back', () => {
    const context = applied();
    context.change({ width: 380 });
    context.wait();
    assert.equal(context.excess(), 0);
    assert.equal(context.primary.style.getPropertyValue('--ynv-column-min'), '364px');
    context.change({ width: 600, height: 900, screen: [600, 960] });
    context.wait();
    assertClean(context);
    assert.equal(context.events.at(-1), 'BLOCKED:no-overflow');
    assert.ok(context.events.includes('RELEASED:not-needed'));
});

test('no effect, harm and other causes are withdrawn, and not tried again in the same condition', () => {
    const cases = {
        'still-wide:document': { detachedWide: 435 }, // independent, and just as wide

        'still-wide:document ': { wideChild: 416, isPlayerOutside: true }, // 5px are left without gutters
        'outside:player': { playerMin: 240 * 16 / 9 }, // would make the page even wider
        'outside:column': { ruleWorks: false }
    };
    for (const [name, change] of Object.entries(cases)) {
        const reason = name.trim();
        const context = createColumnPage({ setup: ({ css }) => Object.assign(css, change) });
        context.wait();
        assertClean(context, reason);
        assert.ok(context.events.includes(`RELEASED:${reason}`), context.events.join(' '));
        assert.equal(context.events.at(-1), 'STOPPED:failed-here-before');
        const names = context.settings();
        assert.ok(names.length >= 3 && names.length <= SETTINGS.length && new Set(names).size === names.length,
            `each setting at most once: ${names}`);
        assert.deepEqual([context.stages[0][0], context.stages[1][2], ...context.stages.at(-1).slice(0, 2)],
            ['before', reason, 'withdrawn', 24], 'back to where it was');
        const { writes } = context.primary;
        for (let i = 0; i < 5; i += 1) {
            context.change({ scrollX: i });
            context.wait();
        }
        context.change(context.LANDSCAPE);
        context.wait();
        context.change(context.PORTRAIT);
        context.wait();
        assert.equal(context.primary.writes, writes, 'not repeated');
    }
});

test('overflow that appears later and elsewhere does not take a good correction away', () => {
    const context = applied();
    context.change({ detachedWide: 460 });
    context.wait();
    assert.ok(context.isApplied());
    context.change({ detachedWide: 0, playerMin: 430 });
    context.wait();
    assertClean(context);
    assert.ok(context.events.includes('RELEASED:outside:player'), 'the content of the column does');
});

test('a page that reacts to the correction cannot make it flicker forever', () => {
    const context = createColumnPage();
    const { container } = { container: context.columns };
    // Two columns whenever it was corrected.
    let sidebar = null;
    for (let i = 0; i < 30 && context.events.at(-1) !== 'STOPPED:did-not-last'; i += 1) {
        context.settle();
        if (context.isApplied() && !sidebar) {
            sidebar = container.append(new FakeElement('div', { id: 'secondary', rect: [56, 420, 200, 900] }));
        } else if (!context.isApplied() && sidebar) {
            sidebar.detach();
            sidebar = null;
        }
        context.change({});
        context.settle();
        if (!sidebar) context.browser.runTimers();
    }
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
    assertClean(context);
});

test('SPA, replacement, fullscreen, pagehide and destroy restore the column exactly', () => {
    const cases = {
        otherVideo: ({ browser, hrefOf }) => browser.navigate(hrefOf('BBBBBBBBBBB')),
        otherList: ({ browser, hrefOf }) => browser.navigate(hrefOf('AAAAAAAAAAA', '&list=PLy')),
        home: ({ browser }) => browser.navigate('https://www.youtube.com/'),
        fullscreen: ({ browser, document }) => browser.setFullscreen(document),
        playerFullscreen: ({ browser, player }) => browser.setFullscreen(player),
        pagehide: ({ window }) => window.emit('pagehide'),
        lifecycleDestroy: ({ lifecycle }) => lifecycle.destroy(),
        featureDestroy: ({ feature }) => feature.destroy(),
        controllerDestroy: ({ controller }) => controller.destroy(),
        replaced: (context) => {
            const { columns, primary } = context;
            columns.append(new FakeElement('div', { id: 'primary', children: [...primary.children] }));
            primary.detach();
            context.change({});
            context.browser.runFrame();
        }
    };
    for (const [name, leave] of Object.entries(cases)) {
        const context = applied();
        leave(context);
        assertClean(context, name);
        assert.equal(context.browser.timers.size <= 1, true, name);
    }
    const context = applied({ setup: ({ primary }) => { primary.attributes.style = 'color: red;'; } });
    context.browser.setFullscreen(context.document);
    assert.equal(context.primary.attributes.style, 'color: red;', 'the page keeps its own inline style');
});

test('it returns after SPA, fullscreen and the back/forward cache', () => {
    const context = applied();
    context.browser.navigate(context.hrefOf('BBBBBBBBBBB'));
    context.wait();
    assertClean(context, 'the page still shows the previous video');
    context.root.attributes['video-id'] = 'BBBBBBBBBBB';
    context.change({});
    context.wait();
    assert.equal(context.excess(), 0);
    for (let i = 0; i < 3; i += 1) {
        context.browser.setFullscreen(context.document);
        context.wait();
        assertClean(context);
        assert.equal(context.events.at(-1), 'INACTIVE:fullscreen-DOCUMENT');
        assert.notEqual(context.videoEvents.at(-1), 'INACTIVE:fullscreen-NONE', 'the other correction takes over');
        context.browser.setFullscreen(null);
        context.wait();
        assert.equal(context.excess(), 0, `round ${i}`);
        assert.equal(context.videoEvents.at(-1), 'INACTIVE:fullscreen-NONE');
    }
    context.window.emit('pagehide');
    context.window.emit('pageshow');
    context.wait();
    assert.equal(context.excess(), 0);
});

test('a waiting correction is cancelled by leaving', () => {
    for (const leave of [
        ({ browser, document }) => browser.setFullscreen(document),
        ({ window }) => window.emit('pagehide'),
        ({ browser }) => browser.navigate('https://www.youtube.com/')
    ]) {
        const context = createColumnPage();
        const [{ callback }] = context.browser.timers.values();
        leave(context);
        assert.equal(context.browser.timers.size, 0);
        callback(); // a timer that had already fired
        context.wait();
        assert.equal(context.primary.writes, 0);
    }
});

test('a value changed by someone else is kept, and this page is left alone', () => {
    const context = applied();
    context.primary.setAttribute('data-ynv-column-fit', 'theirs');
    context.change({});
    context.wait();
    assert.deepEqual(context.primary.attributes, { 'data-ynv-column-fit': 'theirs' });
    assert.equal(context.events.at(-1), 'CONFLICT:yielded-for-this-target');
});

test('the width copy holds the page before, after and withdrawn, within the limit', () => {
    const run = (change) => {
        const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
        let context = null;
        context = createColumnPage({
            trace: true, playlist: true,
            setup: ({ css, details }) => {
                Object.assign(css, change);
                // A row that cuts off its buttons, and a title that only wraps.
                const row = details.append(new FakeElement('div', { id: 'actions', scrollWidth: 440 }));
                row.computed = { overflowX: 'hidden' };
                Object.defineProperty(row, 'clientWidth', { get: () => details.clientWidth });
                details.append(new FakeElement('div', { id: 'title' }));
            },
            onStage: (stage, snapshot, verdict, setting) =>
                diagnostics.recordColumnStage(stage, snapshot, verdict, {
                    fixed: context.adapter.readFixedBoxes(), clipped: context.adapter.readClippedRows(),
                    ...(stage === 'after' && verdict && { path: context.adapter.readColumnPath() })
                }, setting)
        });
        context.wait();
        diagnostics.probe('watch-column', { state: 'APPLIED', reason: 'confirmed' });
        diagnostics.recordWidthPath(context.adapter.readWidthPath());
        const text = diagnostics.exportCompact('width', { build: 'P2-2-0123456789', boot: 'STARTED' });
        assert.ok(text.length <= LIMIT, String(text.length));
        assert.doesNotMatch(text, /AAAA|PLx|youtube\.com/);
        return JSON.parse(text);
    };
    const { stages: { before, after, withdrawn }, correction, attempts } = run({});
    assert.equal(correction.state, 'APPLIED');
    assert.deepEqual([before.client[0], before.inner[0], before.scrollWidth, before.excess.document], [411, 435, 435, 24]);
    assert.deepEqual([after.client[0], after.inner[0], after.scrollWidth, after.excess.document], [411, 411, 411, 0]);
    assert.deepEqual([before.edges.column, after.edges.column], [[-7.6, 435], [8, 411.4]]);
    assert.deepEqual([before.fixed, after.fixed],
        [[['div#masthead-container', 0, 435]], [['div#masthead-container', 0, 411]]]);
    assert.deepEqual([before.minWidth, after.minWidth, before.verdict, after.verdict], [426.7, 395.4, null, 'OK']);
    assert.deepEqual([before.clipped, after.clipped],
        [[['div#actions', 13, 'CUT']], [['div#actions', 45, 'CUT']]], 'cut off, not wrapped');
    assert.equal(withdrawn, 'NOT_OBSERVED');
    assert.deepEqual(attempts.map(([, setting, verdict]) => [setting, verdict]), [['half', 'OK']]);
    assert.equal(after.path, undefined, 'only a failure needs one');

    const failed = run({ playerMin: 240 * 16 / 9 });
    assert.equal(failed.stages.after.verdict, 'outside:player');
    assert.deepEqual(failed.stages.withdrawn.edges, failed.stages.before.edges);
    assert.deepEqual(failed.attempts.map(([, setting]) => setting), ['half', 'half-left', 'none', 'half-room'],
        'the last one once it was known how much room is missing');

    assert.ok(failed.stages.after.path.some(([, label]) => label === 'ytd-watch-metadata'), 'even when it fits');

    // Content that is too wide in every setting: the path while it was applied.
    const wide = run({ wideChild: 420 });
    const { path, pathTruncated, scrollWidth } = wide.stages.after;
    assert.equal(scrollWidth, 420);
    assert.deepEqual(path.map(([parent, label]) => [parent, label]).slice(0, 2),
        [[null, 'div#primary'], [0, 'ytd-watch-metadata']], 'details first');
    const excess = wide.pathColumns.indexOf('contentExcess');
    assert.equal(path[1][excess], 37, 'inside its own box, but wider than that: 420 of 383');
    assert.equal(pathTruncated, false);
    assert.equal(wide.stages.withdrawn.path, undefined, 'not mixed with the reading afterwards');
});

// The case of the device in which every setting failed: something that sticks out
// by 18.4, and a control at the end of a row that cuts it off, up to 437. Its
// width is not known from the device: this one gives the same five verdicts, which
// needs a middle between 384.8 and 403.4.
function runLost({ row = 444.6, width = 84, change = () => {}, repeat = 0 } = {}) {
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    let context = null;
    let uncorrected = null;
    context = createColumnPage({
        trace: true, playlist: true,
        setup(page) {
            withRow(row, width)(page);
            Object.assign(page.css, STICKING_OUT);
            const [actions] = page.details.children.slice(-1);
            for (let index = 0; index < 13; index += 1) {
                const button = actions.append(new FakeElement('button'));
                Object.defineProperty(button, 'rect', { get: () => [300, page.details.rect[1] + index * 20, 20, 36] });
            }
            change(page, actions);
        },
        onStage(stage, snapshot, verdict, setting) {
            if (stage === 'before') uncorrected = snapshot;
            if (verdict === 'controls-lost') {
                const ids = findLostControls(uncorrected, snapshot);
                diagnostics.recordLostControls(setting, ids, uncorrected.column.controls.boxes,
                    snapshot.column.controls.boxes, context.adapter.describeControls(ids));
            }
            diagnostics.recordColumnStage(stage, snapshot, verdict, {
                fixed: context.adapter.readFixedBoxes(), clipped: context.adapter.readClippedRows(),
                ...(stage === 'after' && verdict && { path: context.adapter.readColumnPath() })
            }, setting);
        }
    });
    context.wait();
    for (let index = 0; index < repeat; index += 1) {
        context.change({});
        context.wait();
    }
    diagnostics.recordWidthPath(context.adapter.readWidthPath());
    const text = diagnostics.exportCompact('width', { build: 'P3-1-0123456789', boot: 'STARTED' });
    assert.ok(text.length <= LIMIT, String(text.length));
    assert.doesNotMatch(text, /AAAA|PLx|youtube\.com|SECRET/);
    return { context, copy: JSON.parse(text) };
}

test('a lost control is followed on its own: where it was, what cuts it off, and why', () => {
    const { context, copy } = runLost({ repeat: 5 });
    assert.equal(context.events.at(-1), 'STOPPED:failed-here-before');
    assertClean(context);
    assert.equal(copy.attempts.length, 5, 'not tried again');
    const verdicts = Object.fromEntries(copy.attempts.map(([, setting, verdict]) => [setting, verdict]));
    assert.deepEqual(verdicts, {
        half: 'controls-lost', 'half-left': 'controls-lost', 'half-room': 'controls-lost',
        none: 'still-wide:document', room: 'controls-lost'
    }, 'as on the device');
    const room = copy.attempts.find(([, setting]) => setting === 'room');
    assert.equal(room[3], 411, 'no overflow, as on the device');
    assert.deepEqual(room[6], [13, 1]);

    const { controls, moves, moveColumns, others } = copy.lostControls;
    assert.equal(controls.length, 1, 'the same one in every setting');
    assert.equal(others, 0);
    const [control] = controls;
    assert.deepEqual([control.number, control.label, control.around, control.relation, control.use],
        [0, 'button', ['div#actions', 'ytd-watch-metadata'], 'ALONE', 'USABLE']);
    assert.equal(control.id, undefined);
    assert.deepEqual(control.before, [353, 437, 395, 0, 411]);
    const at = (row, name) => row[moveColumns.indexOf(name)];
    const last = moves.find((row) => at(row, 'setting') === 'room');
    assert.deepEqual([at(last, 'left'), at(last, 'middle'), at(last, 'reason'), at(last, 'cutBy')],
        [360.6, 402.6, 'CUT_OFF_RIGHT', 'div#actions']);
    assert.ok(at(last, 'limitRight') < 395);
    assert.deepEqual(moves.map((row) => at(row, 'number')), moves.map(() => 0));
});

test('what looks like a decoration or a copy is only described; the protection stays as strict', () => {
    const cases = {
        INVISIBLE: ({ last }) => { last.computed = { visibility: 'hidden' }; },
        NO_POINTER: ({ last }) => { last.computed = { pointerEvents: 'none' }; },
        TRANSPARENT: ({ last }) => { last.computed = { opacity: '0' }; },
        DISABLED: ({ last }) => { last.attributes.disabled = ''; },
        ARIA_HIDDEN: ({ last }) => { last.attributes['aria-hidden'] = 'true'; }
    };
    for (const [use, make] of Object.entries(cases)) {
        const { context, copy } = runLost({ change: (page, actions) => make({ last: actions.children[0] }) });
        assert.equal(copy.lostControls.controls[0].use, use);
        assert.equal(context.isApplied(), false, use);
        assert.equal(context.events.at(-1), 'STOPPED:failed-here-before');
    }
    const relation = (change) => runLost({ change }).copy.lostControls.controls.map((control) => control.relation);
    const copyOf = (box) => {
        const element = new FakeElement('a');
        Object.defineProperty(element, 'rect', { get: () => box.rect });
        return element;
    };
    assert.deepEqual(relation((page, actions) => actions.append(copyOf(actions.children[0]))), ['SAME_PLACE', 'SAME_PLACE']);
    assert.deepEqual(relation((page, actions) => actions.children[0].append(copyOf(actions.children[0]))),
        ['AROUND_ANOTHER', 'INSIDE_ANOTHER']);
    // More of them than are described are counted.
    const many = runLost({ change(page, actions) {
        for (let index = 0; index < 6; index += 1) actions.append(copyOf(actions.children[0]));
    } }).copy.lostControls;
    assert.equal(many.controls.length, 4);
    assert.ok(many.others > 0);
});

test('a control that stays in reach is not listed, and nothing is without a failure', () => {
    const { context, copy } = runLost({ row: 400 });
    assert.ok(context.isApplied(), context.events.join(' '));
    assert.equal(copy.lostControls, undefined);
});

test('the width copy says how the start was decided, also when nothing was tried', () => {
    const run = (change) => {
        const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
        let context = null;
        context = createColumnPage({
            trace: true, setup: withCss(change),
            onStartCheck: (snapshot, reason) => diagnostics.recordStartCheck(describeStart(snapshot), reason),
            onStage: (stage, snapshot, verdict, setting) =>
                diagnostics.recordColumnStage(stage, snapshot, verdict,
                    { fixed: context.adapter.readFixedBoxes(), clipped: context.adapter.readClippedRows() }, setting)
        });
        context.wait();
        diagnostics.recordWidthPath(context.adapter.readWidthPath());
        const text = diagnostics.exportCompact('width');
        assert.ok(text.length <= LIMIT);
        assert.doesNotMatch(text, /AAAA|youtube\.com/);
        return JSON.parse(text);
    };
    const ok = run(STICKING_OUT);
    assert.deepEqual(ok.startCheck, {
        t: 0, reason: 'OK', columnRight: 435, columnExcess: 2, contentRight: 437.4, watchRight: 437,
        documentRight: 437, client: 411, passesOn: true, gutters: [16, 16], room: 19
    });
    const last = ok.attempts.at(-1);
    assert.equal(last[2], 'OK');
    const [left, right] = last[ok.attemptColumns.indexOf('gutters')];
    assert.ok(left === 8 && right >= 18.4 && right <= 20.4, `${left} ${right}`);
    const blocked = run({ detachedWide: 437 });
    assert.deepEqual([blocked.startCheck.reason, blocked.startCheck.columnExcess, blocked.startCheck.contentRight,
        blocked.startCheck.documentRight, blocked.startCheck.room], ['overflow-elsewhere', 0, 435.4, 437, 0]);
    assert.deepEqual(blocked.attempts, []);
});

test('the stylesheet changes only the marked column, and how the marked line breaks, outside of fullscreen', () => {
    const all = source('watch-column.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
    const [css, ...lines] = all.split(/(?<=\}) /);
    for (const rule of lines) {
        const [selectors, body] = rule.split(' { ');
        selectors.split(/, (?=:root)/).forEach((selector) =>
            assert.ok(selector.startsWith(':root:not(:fullscreen) [data-ynv-info-lines="active"] #info'), selector));
        assert.doesNotMatch(body, /overflow:|overflow-[xy]|display: none|visibility|opacity|position|clip|ellipsis|font|line-height|transform/);
    }
    assert.equal(css, ':root:not(:fullscreen) [data-ynv-column-fit="active"] { ' +
        ['min-width: var(--ynv-column-min)', ...['margin-left', 'margin-right', 'padding-left', 'padding-right']
            .map((name) => `${name}: var(--ynv-column-${name})`)].map((rule) => `${rule} !important; `).join('') + '}');
});

test('the correction holds no measured width', () => {
    const code = source('watch-column-policy.js');
    assert.doesNotMatch(code, /\b(411|412|426|435|379|757|24|16)\b/);
    assert.doesNotMatch(code, /setAttribute|\.style\b|setProperty|scrollTo|scrollBy|\.click\(|\.focus\(|setTimeout|setInterval|requestAnimationFrame|querySelector|\bfetch\b|\bchrome\.|overflow-x|contentDocument/);
});
