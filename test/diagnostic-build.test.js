const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../scripts/build-diagnostic.js');
const { watchRoot, createBrowser } = require('./fixtures/fake-browser.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8');
const product = JSON.parse(read('manifest.json'));
const diagnostic = JSON.parse(read('diagnostic/manifest.json'));
const [ui, runtime] = diagnostic.content_scripts;

function readZip(zip) {
    const files = new Map();
    let offset = 0;
    while (zip.readUInt32LE(offset) === 0x04034b50) {
        const size = zip.readUInt32LE(offset + 18);
        const nameLength = zip.readUInt16LE(offset + 26);
        const start = offset + 30 + nameLength;
        files.set(zip.toString('utf8', offset + 30, start), zip.subarray(start, start + size));
        offset = start + size;
    }
    return files;
}

test('the product never loads diagnostic code', () => {
    assert.doesNotMatch(read('manifest.json'), /diagnostic/i);
    for (const file of product.content_scripts[0].js) assert.doesNotMatch(read(file), /DiagnosticPanel|ynv-diagnostic/, file);
});

test('the diagnostic build runs the runtime of the product, corrects nothing and has no extra access', () => {
    assert.deepEqual(Object.keys(diagnostic).sort(),
        ['content_scripts', 'description', 'manifest_version', 'name', 'version', 'version_name']);
    assert.notEqual(diagnostic.name, product.name);
    for (const script of diagnostic.content_scripts) {
        assert.deepEqual(Object.keys(script).sort(), ['js', 'matches', 'run_at']);
        assert.deepEqual(script.matches, product.content_scripts[0].matches);
        assert.equal(script.run_at, product.content_scripts[0].run_at);
    }
    // The panel is a separate, earlier entry so it can report a runtime failure.
    assert.deepEqual(ui.js, ['diagnostic/build-info.js', 'diagnostic/panel.js']);
    assert.deepEqual(runtime.js, [
        'src/page-target.js', 'src/youtube-adapter.js', 'src/adapter-diagnostics.js', 'src/layout-snapshot.js',
        'src/feature-capability.js', 'src/lifecycle.js', 'src/video-content.js', 'src/chat-state.js',
        'src/overflow-analysis.js', 'src/diagnostic-recorders.js', 'src/compact-export.js',
        'src/diagnostics.js', 'src/page-signals.js', 'diagnostic/delayed-sample.js', 'diagnostic/boot.js'
    ]);
});

test('diagnostic UI does not read, operate or transmit anything from YouTube', () => {
    for (const file of ['diagnostic/panel.js', 'diagnostic/boot.js', 'diagnostic/delayed-sample.js']) {
        for (const pattern of [
            /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|youtubei|ytcfg|ytInitial/,
            /cookie|localStorage|sessionStorage|indexedDB|\bchrome\./i,
            // The one-shot delayed sample owns the only timer of the build.
            file.endsWith('delayed-sample.js') ? /setInterval|requestAnimationFrame|MutationObserver/
                : /setInterval|setTimeout|requestAnimationFrame|MutationObserver/,
            /\.click\(|dispatchEvent|pushState|replaceState|location|(?<!report\.)history/,
            /requestFullscreen|exitFullscreen|orientation\.(lock|unlock)/,
            /contentDocument|contentWindow|postMessage|innerHTML|\beval\(/,
            /ytd-|movie_player|\.focus\(\)(?<!output\.focus\(\))|scrollTo|scrollBy|querySelector|document\.(title|body|URL)|userAgent|error\.(message|stack)/
        ]) assert.doesNotMatch(read(file), pattern, `${file}: ${pattern}`);
    }
    assert.equal(read('diagnostic/delayed-sample.js').match(/setTimeout/g).length, 1);
});

test('the ZIP is reproducible, rooted at manifest.json and matches the sources', () => {
    const { buildId, files, zip } = build('D3');
    assert.ok(zip.equals(build('D3').zip));
    const entries = readZip(zip);
    assert.equal([...entries.keys()][0], 'manifest.json');
    assert.deepEqual([...entries.keys()].sort(), ['manifest.json', ...ui.js, ...runtime.js].sort());
    for (const [name, data] of files) assert.ok(entries.get(name).equals(data), name);
    for (const file of runtime.js) {
        assert.equal(entries.get(file).toString('utf8'), read(file).replaceAll('\r\n', '\n'), file);
    }
    assert.match(buildId, /^D3-[0-9a-f]{10}$/);
    assert.ok(entries.get('diagnostic/build-info.js').includes(buildId));
});

function boot({ skip = [], panel = true, repeat = 1 } = {}) {
    const browser = createBrowser({
        href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', root: watchRoot('AAAAAAAAAAA')
    });
    const seen = { boot: [], refreshed: 0, diagnostics: null };
    browser.window.performance = { now: () => 1 };
    if (panel) {
        browser.window.YouTubeNarrowViewDiagnosticPanel = {
            connect: (diagnostics) => { seen.diagnostics = diagnostics; },
            setBoot: (state) => seen.boot.push(state),
            refresh: () => { seen.refreshed += 1; }
        };
    }
    const context = vm.createContext({ window: browser.window, URL, structuredClone });
    for (let i = 0; i < repeat; i += 1) {
        runtime.js.filter((file) => !skip.includes(file))
            .forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    }
    return { browser, seen };
}

test('boot connects the shared runtime to the collector exactly once', () => {
    const { browser, seen } = boot({ repeat: 2 });
    browser.runFrame();
    assert.deepEqual(seen.boot, ['STARTED']);
    assert.equal(seen.refreshed, 1);
    const report = JSON.parse(seen.diagnostics.exportText());
    assert.equal(report.stopPoint, 'THRESHOLD_UNDECIDED');
    assert.equal(report.runtime.generation, 1);
});

test('boot adds observe-only fullscreen signals and removes them on destroy', () => {
    const { browser, seen } = boot();
    browser.runFrame();
    const video = browser.document.querySelector('video');
    const events = () => JSON.parse(seen.diagnostics.exportText()).events;
    browser.emitDocument('fullscreenchange');
    browser.emitDocument('transitionend', browser.document.querySelector('ytd-live-chat-frame'));
    browser.emitDocument('transitionend', browser.document.querySelector('ytd-watch-metadata'));
    browser.emitDocument('loadedmetadata', video);
    browser.emitDocument('resize', video);
    assert.equal(browser.frames.size, 1, 'one measurement for the burst');
    const { fullscreenchange, 'layout-transition': transition, 'video-metadata': metadata, 'video-resize': resize } = events();
    assert.deepEqual([fullscreenchange, transition, metadata, resize], [1, 1, 1, 1]);
    browser.window.YouTubeNarrowViewRuntime.destroy();
    assert.equal(browser.listenerCount(), 0);
});

test('a runtime that cannot start is reported to the panel as a code', () => {
    const { seen } = boot({ skip: ['src/lifecycle.js'] });
    assert.deepEqual(seen.boot, ['INIT_FAILED:create:TypeError']);
});

test('the runtime still starts when the panel is unavailable', () => {
    const { browser } = boot({ panel: false });
    browser.runFrame();
    assert.notEqual(browser.window.YouTubeNarrowViewRuntime.getCurrent(), null);
});
