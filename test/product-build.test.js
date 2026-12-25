// The product as it ships: started from its manifest, and packed by scripts/build-product.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../scripts/build-product.js');
const { watchRoot, createBrowser, allowWrites } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');
const manifest = JSON.parse(read('manifest.json'));
const [{ css, js }] = manifest.content_scripts;

function start(window, { skip = [] } = {}) {
    const context = vm.createContext({ window, URL, structuredClone });
    js.filter((file) => !skip.includes(file)).forEach((file) => vm.runInContext(read(file), context, { filename: file }));
}

function createProductPage() {
    const page = createColumnPage({ connect: false, readsColumn: false });
    page.lifecycle.destroy();
    start(page.window);
    page.wait(10, 9); // one timer for each correction outside of fullscreen
    return page;
}

test('the product fits the portrait column, gives it back in fullscreen, and corrects it again', () => {
    const page = createProductPage();
    assert.deepEqual([page.isApplied(), page.excess()], [true, 0]);
    page.browser.setFullscreen(page.document);
    assert.deepEqual(page.primary.attributes, {});
    page.wait(10, 9);
    assert.equal(page.isApplied(), false);
    page.browser.setFullscreen(null);
    page.wait(10, 9);
    assert.deepEqual([page.isApplied(), page.excess()], [true, 0]);
});

test('turning the phone and another page undo everything', () => {
    const page = createProductPage();
    page.change(page.LANDSCAPE);
    page.wait(10, 9);
    assert.deepEqual(page.primary.attributes, {});
    page.change(page.PORTRAIT);
    page.wait(10, 9);
    assert.equal(page.isApplied(), true);
    page.browser.navigate('https://www.youtube.com/feed/subscriptions');
    assert.deepEqual(page.primary.attributes, {});
});

test('a second start changes nothing, and the end leaves nothing', () => {
    const page = createProductPage();
    const runtime = page.window.YouTubeNarrowViewRuntime;
    const listeners = page.browser.listenerCount();
    const writes = page.primary.writes;
    start(page.window);
    page.wait(10, 9);
    assert.equal(page.window.YouTubeNarrowViewRuntime, runtime);
    assert.deepEqual([page.browser.listenerCount(), page.primary.writes], [listeners, writes]);
    runtime.destroy();
    assert.deepEqual(page.primary.attributes, {});
    assert.deepEqual([page.browser.timers.size, page.browser.frames.size], [0, 0]);
});

test('a value of somebody else is kept, and the correction gives way', () => {
    const page = createProductPage();
    page.primary.setAttribute('data-ynv-column-fit', 'other');
    page.change({ height: 700 });
    page.wait(10, 9);
    assert.equal(page.primary.getAttribute('data-ynv-column-fit'), 'other');
    page.change({ height: 757 });
    page.wait(10, 9);
    assert.equal(page.primary.getAttribute('data-ynv-column-fit'), 'other');
});

test('the product fits the picture in fullscreen beside the chat, and restores it', () => {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', root });
    const { window, document } = browser;
    const find = (selector) => root.querySelector(selector);
    const video = allowWrites(find('video'));
    start(window);
    browser.runFrame();
    Object.assign(video, { videoWidth: 854, videoHeight: 480 });
    video.computed = { position: 'absolute', left: '96px', top: '0px' };
    Object.assign(document, { clientWidth: 923, clientHeight: 411, topmost: find('iframe') });
    find('#movie_player').place([36, 0, 521.4, 411.4]);
    video.place([36, 96, 732, 412]);
    ['ytd-live-chat-frame', 'iframe'].forEach((name) => find(name).place([60, 521.4, 402, 596]));
    browser.setFullscreen(document);
    browser.runFrame();
    browser.runTimers();
    browser.runFrame();
    assert.deepEqual(['left', 'top', 'width', 'height'].map((name) => video.style.getPropertyValue(`--ynv-fit-${name}`)),
        ['0px', '59.17px', '521.4px', '293.06px']);
    browser.setFullscreen(null);
    assert.deepEqual(video.attributes, {});
});

test('with a part missing it does not start, and the page stays as it is', () => {
    // These two are first used by a measurement, which then fails before any feature hears of it.
    const later = ['src/layout-snapshot.js', 'src/feature-capability.js'];
    for (const missing of js.filter((file) => file !== 'src/content.js' && !later.includes(file))) {
        const browser = createBrowser({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', root: watchRoot('AAAAAAAAAAA') });
        assert.throws(() => start(browser.window, { skip: [missing] }), { name: 'TypeError' }, missing);
        assert.equal(browser.window.YouTubeNarrowViewRuntime, undefined, missing);
        assert.equal(browser.frames.size, 0, missing);
    }
    for (const missing of later) {
        const page = createColumnPage({ connect: false, readsColumn: false });
        page.lifecycle.destroy();
        assert.throws(() => {
            start(page.window, { skip: [missing] });
            page.wait(10, 9);
        }, { name: 'TypeError' }, missing);
        assert.deepEqual(page.primary.attributes, {}, missing);
    }
});

test('the product ZIP is reproducible, named after its content and has nothing else in it', () => {
    const { files, zip, hash, name } = build();
    assert.ok(zip.equals(build().zip));
    assert.equal(name, `narrow-view-${manifest.version}-${hash.slice(0, 10)}`);
    assert.equal(files[0][0], 'manifest.json');
    assert.deepEqual(files.map(([file]) => file).sort(), [
        'manifest.json', '_locales/en/messages.json', '_locales/ja/messages.json', ...Object.values(manifest.icons), ...css, ...js
    ].sort());
    for (const [file, data] of files.filter(([file]) => !file.endsWith('.png'))) {
        assert.equal(data.toString('utf8'), read(file), file);
        assert.doesNotMatch(data.toString('utf8'), /KNO-\d|AGENTS\.md|CLAUDE\.md|YouTubeNarrowViewTrial|ynv-diagnostic/, file);
    }
});

// A copy of what the product is built from, changed by the test.
function buildChanged(change) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ynv-product-'));
    try {
        for (const name of ['manifest.json', '_locales', 'icons', 'src']) {
            fs.cpSync(path.join(repository, name), path.join(root, name), { recursive: true });
        }
        const next = JSON.parse(read('manifest.json'));
        change(next, (name, data) => {
            fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
            fs.writeFileSync(path.join(root, name), data);
        });
        fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(next));
        return build(root);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test('diagnostic code, trial code, documents and doubles are refused', () => {
    for (const name of ['src/adapter-diagnostics.js', 'src/diagnostics.js', 'trial/trial.js', 'diagnostic/boot.js',
        'test/lifecycle.test.js', 'AGENTS.md', '../outside.js', 'src/content.js']) {
        assert.throws(() => buildChanged((next, write) => {
            if (!name.startsWith('..')) write(name, 'x');
            else next.name = 'Outside';
            next.content_scripts[0].js.push(name);
        }), name.startsWith('..') ? { code: 'ENOENT' } : /does not belong in the product/, name);
    }
});

test('a translation that lacks a text is refused', () => {
    assert.throws(() => buildChanged((next, write) => write('_locales/ja/messages.json', '{}')), /ja\/messages\.json has no extensionName/);
});

test('the product is not built without its four icons, each a picture of its size', () => {
    const png = (size) => {
        const data = Buffer.alloc(33);
        data.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
        data.writeUInt32BE(size, 16);
        data.writeUInt32BE(size, 20);
        return data;
    };
    const withIcons = (sizes, sizeOf = (size) => size) => buildChanged((next, write) => {
        next.icons = Object.fromEntries(sizes.map((size) => [size, `icons/icon-${size}.png`]));
        sizes.forEach((size) => write(`icons/icon-${size}.png`, sizeOf(size) ? png(sizeOf(size)) : 'text'));
    });
    const names = withIcons([16, 32, 48, 128]).files.map(([name]) => name).filter((name) => name.endsWith('.png'));
    assert.deepEqual(names, [16, 32, 48, 128].map((size) => `icons/icon-${size}.png`));
    assert.throws(() => buildChanged((next) => { delete next.icons; }), /icons need the sizes/);
    assert.throws(() => buildChanged((next) => { next.icons[48] = 'icons/none.png'; }), { code: 'ENOENT' });
    assert.throws(() => withIcons([16, 48, 128]), /icons need the sizes/);
    assert.throws(() => withIcons([16, 32, 48, 128], (size) => (size === 48 ? 40 : size)), /icon-48\.png is not a PNG of 48px/);
    assert.throws(() => withIcons([16, 32, 48, 128], (size) => (size === 16 ? 0 : size)), /icon-16\.png is not a PNG/);
});
