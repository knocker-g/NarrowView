const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { LIMIT } = require('../src/compact-export.js');
const { FakeElement, createBrowser, watchRoot, allowWrites } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');
const [, runtime] = JSON.parse(read('trial/manifest.json')).content_scripts;
const HOME = 'https://www.youtube.com/';
const WATCH = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';

function start(browser) {
    const seen = {};
    const { window } = browser;
    window.performance = { now: () => 1 };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(collector, controls) { Object.assign(seen, { collector, controls }); }, setBoot(state) { seen.boot = state; }, refresh() {}
    };
    const context = vm.createContext({ window, URL, structuredClone });
    runtime.js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    assert.equal(seen.boot, 'STARTED');
    return {
        copy() {
            seen.controls.readWidth();
            const text = seen.collector.exportCompact('width', { build: 'P3-1-0123456789' });
            assert.ok(text.length <= LIMIT, String(text.length));
            assert.doesNotMatch(text, /AAAA|youtube\.com|watch\?/);
            const { pages } = JSON.parse(text);
            return { home: pages.home, ...Object.fromEntries(pages.rows.map(([slot, ...values]) =>
                [slot, Object.fromEntries(values.map((value, index) => [pages.columns[index + 1], value]))])) };
        }
    };
}

// A home page, with or without the navigation at the left.
function createHome({ rail = true } = {}) {
    const browser = createBrowser({ href: HOME, width: 411, height: 757 });
    const { document, manager } = browser;
    document.scrollWidth = 411;
    const app = manager.parentNode;
    const masthead = app.append(new FakeElement('ytd-masthead', { rect: [0, 0, 411, 56] }));
    masthead.append(new FakeElement('div', { id: 'end', rect: [0, 300, 111, 56] }));
    app.append(new FakeElement('ytd-mini-guide-renderer', { rect: rail ? [56, 0, 72, 700] : null }));
    app.append(new FakeElement('tp-yt-app-drawer', { id: 'guide', rect: [0, -240, 240, 757] })).visible = false;
    const home = manager.append(new FakeElement('ytd-browse', { rect: [56, rail ? 72 : 0, rail ? 339 : 411, 3000] }));
    return { browser, home, masthead };
}

test('home and the watch page after it can be compared in one copy', () => {
    for (const rail of [true, false]) {
        const { browser, home, masthead } = createHome({ rail });
        const { copy } = start(browser);
        const { window, manager } = browser;
        window.navigation.emit('navigate'); // still home
        const root = manager.append(watchRoot('AAAAAAAAAAA'));
        home.rect = null;
        masthead.children[0].rect = [0, 330, 111, 56]; // cut off at the right
        browser.navigate(WATCH);
        browser.runFrame();
        const result = copy();
        assert.equal(result.home, 'OBSERVED');
        const { homeBefore, watchFirst, now } = result;
        assert.deepEqual([homeBefore.kind, homeBefore.cause, homeBefore.isWatchShown], ['HOME', 'navigate', false]);
        assert.deepEqual([homeBefore.rail, homeBefore.main], rail ? [[0, 72], [72, 411]] : ['NOT_RENDERED', [0, 411]]);
        assert.equal(homeBefore.drawer, 'NOT_RENDERED', 'a closed drawer is no navigation at the left');
        assert.deepEqual([watchFirst.kind, watchFirst.isWatchShown, watchFirst.headerEnd], ['WATCH', true, [330, 441]]);
        assert.deepEqual([now.kind, now.markers, now.client], ['WATCH', 0, [411, 757]]);
        // Back home: the watch page is kept, but hidden.
        root.rect = null;
        home.rect = [56, 0, 411, 3000];
        browser.navigate(HOME);
        const back = copy();
        assert.deepEqual([back.now.kind, back.now.isWatchShown, back.now.markers], ['HOME', false, 0]);
        assert.equal(back.homeAfter.kind, 'HOME');
        assert.equal(back.homeBefore.cause, 'navigate', 'the first one is kept');
    }
});

test('a watch page that was opened directly says that home was not observed', () => {
    const { copy } = start(createBrowser({ href: WATCH, root: watchRoot('AAAAAAAAAAA'), width: 411 }));
    const { home, homeBefore, now } = copy();
    assert.deepEqual([home, homeBefore], ['NOT_OBSERVED_IN_THIS_DOCUMENT', undefined]);
    assert.deepEqual([now.kind, now.header, now.rail], ['WATCH', 'MISSING', 'MISSING']);
});

test('nothing stays written on the home page after a corrected watch page', () => {
    const page = createColumnPage({ connect: false, readsColumn: false });
    page.lifecycle.destroy();
    const { copy } = start(page.browser);
    allowWrites(page.root);
    page.wait(10, 13);
    assert.equal(page.isApplied(), true);
    assert.ok(copy().now.markers > 0);
    page.browser.navigate(HOME);
    page.settle();
    assert.deepEqual(page.primary.attributes, {});
    const { writes } = page.primary;
    for (let i = 0; i < 5; i += 1) {
        page.window.emit('resize');
        page.settle();
    }
    assert.equal(page.primary.writes, writes);
    const { now } = copy();
    assert.deepEqual([now.kind, now.markers], ['HOME', 0]);
});

test('the comparison only reads, and stops listening', () => {
    assert.doesNotMatch(read('trial/page-compare.js'),
        /setTimeout|setInterval|requestAnimationFrame|MutationObserver|\bfetch\b|\bchrome\.|localStorage|sessionStorage|querySelector|setAttribute|\.style\b|preventDefault|intercept|\.reload|history/);
});
