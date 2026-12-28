// Static audit of what ships in the extension.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { watchRoot, createBrowser } = require('./fixtures/fake-browser.js');

const repository = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(repository, 'manifest.json'), 'utf8'));
const [contentScript] = manifest.content_scripts;
const sources = contentScript.js.map((file) => ({
    file, code: fs.readFileSync(path.join(repository, file), 'utf8')
}));

test('manifest is MV3 with one top-frame script and no permissions', () => {
    assert.deepEqual(Object.keys(manifest).sort(),
        ['action', 'content_scripts', 'default_locale', 'description', 'icons', 'manifest_version', 'name', 'version']);
    assert.equal(manifest.manifest_version, 3);
    // Only so that its icon is not shown as switched off. It opens nothing, and nobody listens to it.
    assert.deepEqual(manifest.action, { default_icon: manifest.icons });
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.content_scripts.length, 1);
    // Not limited to /watch, so SPA entry from another page is covered.
    assert.deepEqual(Object.keys(contentScript).sort(), ['css', 'js', 'matches', 'run_at']);
    assert.deepEqual(contentScript.matches, ['https://www.youtube.com/*']);
});

test('every translation has the name and a description that says it is unofficial', () => {
    assert.equal(manifest.default_locale, 'en');
    assert.deepEqual([manifest.name, manifest.description], ['__MSG_extensionName__', '__MSG_extensionDescription__']);
    const locales = fs.readdirSync(path.join(repository, '_locales')).sort();
    assert.deepEqual(locales, ['en', 'ja']);
    for (const locale of locales) {
        const { extensionName, extensionDescription, ...others } =
            JSON.parse(fs.readFileSync(path.join(repository, '_locales', locale, 'messages.json'), 'utf8'));
        assert.deepEqual(others, {});
        assert.equal(extensionName.message, 'Narrow View');
        assert.ok(extensionDescription.message.length <= 132, locale);
        assert.match(extensionDescription.message, /unofficial|非公式/i);
        assert.doesNotMatch(extensionDescription.message, /read-only|diagnos|trial|診断|試験/i);
    }
});

// Not shipped, but held to the same rules because the other builds load it.
const diagnostics = [
    'src/adapter-diagnostics.js', 'src/diagnostics.js', 'src/overflow-analysis.js', 'src/diagnostic-recorders.js',
    'src/compact-export.js'
].map((file) => ({ file, code: fs.readFileSync(path.join(repository, file), 'utf8') }));
// Its first two lines say where it came from and name that document. Only they are left out.
const extracted = sources.find(({ file }) => file.endsWith('native-chat-layout-core.js'));
extracted.code = extracted.code.replace(/^\/\/ Extracted from .*\r?\n\/\/ Source and .*\r?\n/, '');

test('diagnostics are not part of the product', () => {
    for (const { file } of diagnostics) assert.ok(!contentScript.js.includes(file), file);
    for (const file of [...contentScript.js, ...contentScript.css]) assert.match(file, /^src\/[a-z-]+\.(js|css)$/);
    const entry = sources.find(({ file }) => file.endsWith('content.js')).code;
    assert.doesNotMatch(entry, /probe|trace|diagnose|report|Diagnostics|requestMeasure/);
    for (const { file, code } of sources) {
        assert.doesNotMatch(code, /YouTubeNarrowView(Trial|Diagnostic|AdapterDiagnostics|PageCompare|Build)|ynv-diagnostic|clipboard/, file);
    }
    // Shipped or not, each source has its place: the early style was not adopted.
    const known = [...contentScript.js, ...contentScript.css, ...diagnostics.map(({ file }) => file), 'src/early-style.js', 'src/early.css'];
    assert.deepEqual(fs.readdirSync(path.join(repository, 'src')).map((name) => `src/${name}`).sort(), known.sort());
});

const writes = /\.style\b|setAttribute|removeAttribute|toggleAttribute|classList|className\s*=|setProperty/;

test('only the ledger writes, and the product has one timer', () => {
    assert.deepEqual(sources.filter(({ code }) => writes.test(code)).map(({ file }) => file), ['src/mutation-ledger.js']);
    const timers = sources.flatMap(({ file, code }) => (code.match(/setTimeout\(/g) ?? []).map(() => file));
    assert.deepEqual(timers, ['src/lifecycle.js']);
});

test('shipped sources contain no content change, network, polling or internal access', () => {
    const forbidden = [
        /innerHTML|outerHTML|insertAdjacent|textContent\s*=/,
        /createElement|appendChild|\.append\(|\.prepend\(|\.remove\(\)|replaceWith|insertBefore/,
        /\.click\(|dispatchEvent|\.focus\(|scrollTo|scrollBy|scrollIntoView/,
        /\.play\(|\.pause\(|pushState|replaceState|navigation\.(navigate|back|forward|reload)/,
        /location\.(assign|replace|reload)|location(\.href)?\s*=[^=]/,
        /contentDocument|contentWindow|postMessage/,
        /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|youtubei|ytcfg|ytInitial/,
        /cookie|authorization|localStorage|sessionStorage|indexedDB/i,
        /requestFullscreen|\.lock\(|\.unlock\(/,
        /userAgent/, /setInterval/, /yt-navigate/, /\bchrome\.|\beval\(|new Function/,
        /liveflow-|LiveFlowNative/
    ];
    for (const { file, code } of [...sources, ...diagnostics]) {
        for (const pattern of forbidden) assert.doesNotMatch(code, pattern, `${file}: ${pattern}`);
        if (file !== 'src/mutation-ledger.js') assert.doesNotMatch(code, writes, file);
    }
});

test('one file leaves fullscreen, by the standard call and in one place, and none holds up a touch', () => {
    const stops = [];
    const calls = sources.flatMap(({ file, code }) => (code.replace(/\/\/.*$/gm, '').match(/exitFullscreen\(/g) ?? []).map(() => file));
    assert.deepEqual(calls, ['src/swipe-exit.js']);
    for (const { file, code } of [...sources, ...diagnostics]) {
        assert.doesNotMatch(code, /preventDefault|stopImmediatePropagation|cancelBubble|returnValue|passive: false|setPointerCapture/, file);
        stops.push(...(code.replace(/\/\/.*$/gm, '').match(/stopPropagation/g) ?? []).map(() => file));
        assert.doesNotMatch(code, /currentTime|playbackRate|\.muted\s*=|\.volume\s*=|fastSeek|seekTo/, file);
        if (file !== 'src/swipe-exit.js') assert.doesNotMatch(code, /exitFullscreen/, file);
    }
    // One event is not passed on beyond the player: where the page's own swipe would begin on
    // something else than the picture. In one place, for one type and on no other node.
    assert.deepEqual(stops, ['src/swipe-exit.js']);
    const { code } = sources.find(({ file }) => file === 'src/swipe-exit.js');
    assert.equal(code.match(/keepFromPage/g).length, 2, 'written once and used once');
    assert.match(code, /lifecycle\.listen\(player\.element, 'pointerdown', keepFromPage, \{ passive: true \}\)/);
});

test('only the adapter names YouTube elements', () => {
    for (const { file, code } of [...sources, ...diagnostics]) {
        if (/adapter(-diagnostics)?\.js$/.test(file)) continue;
        assert.doesNotMatch(code, /ytd-|movie_player|chatframe|querySelector/, file);
    }
});

test('on a page that needs no correction it boots once and touches nothing', () => {
    // The fixture throws on any style access, DOM write, click or iframe access.
    const browser = createBrowser({
        href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
        root: watchRoot('AAAAAAAAAAA', { playlist: true })
    });
    const context = vm.createContext({ window: browser.window, URL, structuredClone });
    const load = () => sources.forEach(({ file, code }) => vm.runInContext(code, context, { filename: file }));
    load();
    const runtime = browser.window.YouTubeNarrowViewRuntime;
    const listeners = browser.listenerCount();
    browser.runFrame();
    assert.equal(runtime.getCurrent().snapshot.watchRoot.status, 'MEASURED');
    load();
    assert.equal(browser.window.YouTubeNarrowViewRuntime, runtime);
    assert.equal(browser.listenerCount(), listeners);
});
