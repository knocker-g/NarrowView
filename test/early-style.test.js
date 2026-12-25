const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createLedger } = require('../src/mutation-ledger.js');
const { createEarlyStyle, MARKER } = require('../src/early-style.js');
const { createDiagnostics } = require('../src/diagnostics.js');
const { watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fixtures/fake-browser.js');

const HOME = 'https://www.youtube.com/';
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const css = fs.readFileSync(path.join(__dirname, '../src/early.css'), 'utf8');

// Returns the first problem. Only marker-scoped rules that set Narrow View
// custom properties are allowed; widen deliberately when a design is approved.
function findCssProblem(source) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (/@|url\(|!important/i.test(text)) return 'at-rule, url or !important';
    for (const [, selectors, body] of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        for (const selector of selectors.split(',')) {
            if (!selector.trim().startsWith(`html[${MARKER.name}="${MARKER.value}"]`)) return `selector ${selector.trim()}`;
        }
        for (const declaration of body.split(';').map((part) => part.trim()).filter(Boolean)) {
            if (!/^--ynv-[a-z-]+\s*:/.test(declaration)) return `declaration ${declaration}`;
        }
    }
    return text.replace(/[^{}]*\{[^{}]*\}/g, '').trim() ? 'unparsed css' : null;
}

function setup({ href = A, narrowMaxWidthPx = 500, root = null } = {}) {
    const browser = createBrowser({ href, root });
    allowWrites(browser.document);
    let clock = 0;
    const diagnostics = createDiagnostics({ now: () => (clock += 1), enabled: true });
    const { lifecycle } = createConnectedRuntime(browser, { narrowMaxWidthPx, probe: diagnostics.probe });
    diagnostics.attach(lifecycle);
    const early = createEarlyStyle({ lifecycle, root: browser.document, createLedger, probe: diagnostics.probe });
    lifecycle.start();
    return {
        browser, lifecycle, early,
        marker: () => browser.document.attributes[MARKER.name],
        timing: () => diagnostics.exportReport().timing.earlyStyle
    };
}

test('early.css is inert without the marker and cannot hide or disable anything', () => {
    assert.equal(findCssProblem(css), null);
    const scope = 'html[data-ynv-early="active"]';
    for (const bad of [
        'video { --ynv-x: 1; }',
        `${scope}, body { --ynv-x: 1; }`,
        `${scope} #chat { display: none; }`,
        `${scope} #chat { pointer-events: none; }`,
        `${scope} { --ynv-x: 1 !important; }`,
        `@media all { ${scope} { opacity: 0; } }`
    ]) assert.notEqual(findCssProblem(bad), null, bad);
});

test('the marker is set before any element exists and its timing is recorded', () => {
    const { browser, marker, timing } = setup();
    assert.equal(marker(), 'active');
    assert.equal(browser.frames.size, 1, 'applied before the first measurement');
    assert.equal(timing().state, 'APPLIED');
    assert.ok(timing().contextToDecision >= 0);
});

test('undecided, wide, non-watch and unknown pages are never marked', () => {
    for (const [options, reason] of [
        [{ narrowMaxWidthPx: null }, 'viewport:threshold-undecided'],
        [{ narrowMaxWidthPx: 300 }, 'viewport:wide'],
        [{ href: HOME }, 'page:other-path'],
        [{ href: 'https://www.youtube.com/live/x' }, 'page:live-path-unconfirmed']
    ]) {
        const { browser, timing } = setup(options);
        assert.equal(browser.document.writes, 0);
        assert.equal(timing().state, 'BLOCKED');
        assert.equal(timing().reason, reason);
    }
});

test('leaving, widening, pagehide and destroy remove the marker', () => {
    for (const lose of [
        ({ browser }) => browser.navigate(HOME),
        ({ browser }) => browser.resizeTo(900),
        ({ browser }) => browser.window.emit('pagehide'),
        ({ lifecycle }) => lifecycle.destroy(),
        ({ early }) => early.destroy()
    ]) {
        const context = setup();
        lose(context);
        assert.equal(context.marker(), undefined, String(lose));
    }
});

test('the marker returns on re-entry and is not rewritten on every event', () => {
    const { browser, marker } = setup({ root: watchRoot('AAAAAAAAAAA') });
    const { writes } = browser.document;
    browser.window.emit('resize');
    browser.runFrame();
    assert.equal(browser.document.writes, writes);
    browser.navigate(HOME);
    browser.navigate(A);
    assert.equal(marker(), 'active');
});

test('a marker changed by someone else is left alone', () => {
    const { browser, marker, lifecycle } = setup();
    browser.document.attributes[MARKER.name] = 'theirs';
    browser.window.emit('resize');
    browser.window.emit('resize');
    lifecycle.destroy();
    assert.equal(marker(), 'theirs');
});

test('a changed marker stays protected through loss and return of the same target', () => {
    const { browser, marker } = setup();
    browser.document.attributes[MARKER.name] = 'theirs';
    browser.resizeTo(900);
    browser.resizeTo(412);
    assert.equal(marker(), 'theirs');
    browser.window.emit('pagehide');
    browser.window.emit('pageshow');
    assert.equal(marker(), 'theirs');
    browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    assert.equal(marker(), 'active');
});
