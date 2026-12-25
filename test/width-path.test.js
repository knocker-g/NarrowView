const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdapter } = require('../src/youtube-adapter.js');
const { createDiagnosticReads } = require('../src/adapter-diagnostics.js');
const { analyzeOverflow } = require('../src/overflow-analysis.js');
const { createDiagnostics } = require('../src/diagnostics.js');
const { LIMIT } = require('../src/compact-export.js');
const { FakeElement, watchRoot, createBrowser } = require('./fixtures/fake-browser.js');

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';

// device: 411px document, 435px of content (portrait)
function setup() {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: A, root, width: 411 });
    const { document, window } = browser;
    document.scrollWidth = 435;
    root.children.forEach((child) => child.place([0, 0, 411, 100]));
    root.place([56, 0, 411, 2000]);
    const add = (parent, options, computed = {}) =>
        Object.assign(parent.append(new FakeElement(options.tag ?? 'div', options)), { computed });
    const adapter = createAdapter({ window, document, diagnose: createDiagnosticReads });
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    const read = () => {
        const reading = adapter.readWidthPath();
        diagnostics.recordWidthPath(reading);
        const text = diagnostics.exportCompact('width');
        assert.ok(text.length <= LIMIT, String(text.length));
        return { reading, text, compact: JSON.parse(text) };
    };
    return { root, browser, document, window, add, read };
}

test('the path leads through all levels to the last box, with its margin and pseudo-elements', () => {
    const { root, add, read, window } = setup();
    const below = add(root, { id: 'below', rect: [300, 0, 411, 200], scrollWidth: 435 });
    const actions = add(below, { id: 'actions', rect: [300, 0, 411, 50], scrollWidth: 435 });
    add(actions, { id: 'fits', rect: [300, 0, 100, 50] });
    const last = add(actions, { id: 'menu', rect: [300, 200, 219, 50] }, {
        marginRight: '16px', marginLeft: '-8px', minWidth: 'auto', boxSizing: 'border-box', transform: 'none'
    });
    const { getComputedStyle } = window;
    window.getComputedStyle = (element, pseudo) => (pseudo === '::after' && element === last
        ? { content: '""', position: 'absolute', width: '24px' } : getComputedStyle(element));
    const { compact } = read();
    const row = (label) => {
        const values = compact.boxes.find(([, name]) => name === label);
        return values && Object.fromEntries(compact.columns.map((name, index) => [name, values[index]]));
    };
    assert.deepEqual(compact.boxes.map(([, label]) => label).slice(0, 5),
        ['html', 'body', 'ytd-app', 'ytd-page-manager', 'ytd-watch-flexy']);
    assert.equal(row('div#below').contentExcess, 24);
    assert.equal(row('div#fits'), undefined);
    const menu = row('div#menu');
    assert.deepEqual([menu.excess, menu.excessWithMargin, menu.marginX, menu.more],
        [8, 24, [-8, 16], { last: 1, pseudo: ['after absolute 24px'] }]);
    assert.equal(compact.boxes[menu.parent][1], 'div#actions');
});

test('a value on html or body is recorded but does not end the search', () => {
    const { root, add, read, document } = setup();
    document.computed = { overflowX: 'hidden' };
    document.body.computed = { overflowX: 'auto' };
    add(root, { id: 'primary', rect: [0, 0, 435, 100] });
    const clip = add(root, { id: 'contents', rect: [0, 0, 411, 100], scrollWidth: 900 }, { overflowX: 'hidden' });
    add(clip, { id: 'items', rect: [0, 0, 900, 100] });
    const { compact } = read();
    const labels = compact.boxes.map(([, label]) => label);
    assert.ok(labels.includes('div#primary'));
    assert.ok(labels.includes('div#contents'), 'recorded');
    assert.ok(!labels.includes('div#items'), 'clipped content cannot widen the page');
    assert.deepEqual(compact.boxes.slice(0, 2).map((box) => box[8]), ['hidden', 'auto']);
});

test('the overflow analysis does not take html or body for a clipping box', () => {
    const box = (label, parent, width, overflowX) => ({
        label, parent, rect: [0, 0, width, 10], clientWidth: width, scrollWidth: width, margin: [0, 0, 0, 0],
        padding: [0, 0, 0, 0], boxSizing: 'border-box', minWidth: 'auto', position: 'static', transform: 'none', overflowX
    });
    const { result, first } = analyzeOverflow({
        status: 'MEASURED', clientWidth: 411, scrollWidth: 435, truncated: false,
        boxes: [box('html', null, 411, 'hidden'), box('body', 0, 411, 'hidden'), box('div#primary', 1, 435, 'visible')]
    });
    assert.deepEqual([result, first], ['CANDIDATE_FOUND', 2]);
});

test('the reading is capped, stays out of player and chat, and holds no page data', () => {
    const { root, add, read } = setup();
    let parent = root;
    for (let depth = 0; depth < 60; depth += 1) {
        parent = add(parent, { id: `SECRET${depth}`, tag: 'secret-tag', rect: [0, 0, 435, 10] });
        for (let i = 0; i < 5; i += 1) add(parent, { rect: [0, 0, 436, 10] });
    }
    root.querySelector('ytd-live-chat-frame').place([0, 0, 500, 100]);
    root.querySelector('iframe').place([0, 0, 500, 100]);
    const { reading, text } = read();
    assert.equal(reading.truncated, true);
    assert.ok(reading.boxes.length <= 40);
    assert.doesNotMatch(text, /SECRET|secret|AAAA|iframe/);
});

test('without a watch page there is nothing to read', () => {
    const { browser, read } = setup();
    browser.manager.children[0].detach();
    assert.equal(read().compact.status, 'UNAVAILABLE');
    assert.equal(JSON.parse(createDiagnostics({ now: () => 1, enabled: true }).exportCompact('width')).status, 'NOT_OBSERVED');
});
