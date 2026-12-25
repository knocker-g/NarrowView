const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../scripts/build-diagnostic.js');
const { LIMIT } = require('../src/compact-export.js');
const { watchRoot, createBrowser, allowWrites } = require('./fixtures/fake-browser.js');
const { createColumnPage } = require('./fixtures/column-page.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');
const product = JSON.parse(read('manifest.json'));
const trial = JSON.parse(read('trial/manifest.json'));
const [, runtime] = trial.content_scripts;

test('the trial has no more access than the product, and corrects with exactly its files', () => {
    assert.deepEqual(Object.keys(trial).sort(),
        ['content_scripts', 'description', 'manifest_version', 'name', 'version', 'version_name']);
    for (const script of trial.content_scripts) {
        assert.deepEqual(script.matches, product.content_scripts[0].matches);
        assert.ok(Object.keys(script).every((key) => ['css', 'js', 'matches', 'run_at'].includes(key)));
    }
    const [{ css, js }] = product.content_scripts;
    assert.deepEqual(runtime.css, css);
    assert.deepEqual(js.filter((file) => !runtime.js.includes(file)), ['src/content.js']);
    assert.ok(!runtime.js.includes('src/content.js') && !runtime.js.includes('diagnostic/delayed-sample.js'));
    // Connected in one place, by the same code as in the product.
    assert.doesNotMatch(read('trial/trial.js'), /createSettledCorrection|createMutationController|createFullscreenVideo|createChatFit|createEntryWait|createLedger/);
    assert.doesNotMatch(read('trial/trial.js'),
        /setTimeout|setInterval|requestAnimationFrame|\bfetch\b|\bchrome\.|querySelector|setAttribute|\.style\b/);
    const timers = runtime.js.flatMap((file) => read(file).match(/setTimeout\(/g) ?? []);
    assert.equal(timers.length, 1, 'one timer in the whole build');
});

test('the trial ZIP is reproducible, rooted at its manifest and complete', () => {
    const { buildId, files, zip } = build('P4-3');
    assert.ok(zip.equals(build('P4-3').zip));
    assert.match(buildId, /^P4-3-[0-9a-f]{10}$/);
    assert.equal(files[0][0], 'manifest.json');
    assert.equal(files[0][1].toString('utf8'), read('trial/manifest.json'));
    const expected = trial.content_scripts.flatMap(({ css = [], js }) => [...css, ...js]);
    assert.deepEqual(files.map(([name]) => name).sort(), ['manifest.json', ...expected].sort());
    for (const [name, data] of files.slice(1, -1)) assert.equal(data.toString('utf8'), read(name), name);
});

test('the assembled trial corrects, explains itself and restores', () => {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', root });
    const { window, document } = browser;
    const find = (selector) => root.querySelector(selector);
    const video = allowWrites(find('video'));
    let diagnostics = null;
    let clock = 0;
    const boots = [];
    window.performance = { now: () => (clock += 1) };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(collector) { diagnostics = collector; }, setBoot: (state) => boots.push(state), refresh() {}
    };
    const context = vm.createContext({ window, URL, structuredClone });
    runtime.js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    assert.deepEqual(boots, ['STARTED']);
    browser.runFrame();
    const correction = () => JSON.parse(diagnostics.exportText()).correction;
    assert.deepEqual([correction().state, correction().reason], ['INACTIVE', 'fullscreen-NONE']);

    Object.assign(video, { videoWidth: 854, videoHeight: 480 });
    video.computed = { position: 'absolute', left: '96px', top: '0px' };
    Object.assign(document, { clientWidth: 923, clientHeight: 411, topmost: find('iframe') });
    find('#movie_player').place([36, 0, 521.4, 411.4]);
    video.place([36, 96, 732, 412]);
    ['ytd-live-chat-frame', 'iframe'].forEach((name) => find(name).place([60, 521.4, 402, 596]));
    browser.setFullscreen(document);
    browser.runFrame();
    assert.equal(correction().state, 'WAITING');
    assert.equal(browser.runTimers(), 1);
    browser.runFrame();
    assert.equal(correction().state, 'APPLIED');
    const fit = Object.fromEntries(['left', 'top', 'width', 'height'].map((name) =>
        [name, Number.parseFloat(video.style.getPropertyValue(`--ynv-fit-${name}`))]));
    assert.deepEqual(fit, { left: 0, top: 59.17, width: 521.4, height: 293.06 });

    const text = diagnostics.exportCompact('fullscreen', { build: 'P2-2-0123456789' });
    assert.ok(text.length <= LIMIT);
    assert.doesNotMatch(text, /AAAAAAAAAAA|youtube\.com/);
    const compact = JSON.parse(text);
    assert.deepEqual(compact.correction.log.slice(-2).map(([, state]) => state), ['WAITING', 'APPLIED']);
    assert.equal(compact.entries.at(-1).source, 'EVENT');
    assert.equal(JSON.parse(diagnostics.exportCompact('summary')).correction.applied, 1);
    browser.setFullscreen(null);
    assert.deepEqual(video.attributes, {});
    assert.equal(correction().reason, 'fullscreen-NONE');
    assert.equal(browser.timers.size, 0);
});

test('the assembled trial also fits the portrait column, and tells both corrections apart', () => {
    const page = createColumnPage({ connect: false, readsColumn: false });
    page.lifecycle.destroy();
    const { window, primary, browser } = page;
    let diagnostics = null;
    window.performance = { now: () => 1 };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(collector) { diagnostics = collector; }, setBoot() {}, refresh() {}
    };
    const context = vm.createContext({ window, URL, structuredClone });
    runtime.js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    page.wait(10, 9); // one timer for each correction outside of fullscreen
    assert.equal(primary.getAttribute('data-ynv-column-fit'), 'active');
    assert.equal(page.excess(), 0);
    const { correction, columnCorrection, policy } = JSON.parse(diagnostics.exportText());
    assert.deepEqual([correction.state, columnCorrection.state, policy.state],
        ['INACTIVE', 'APPLIED', 'FULLSCREEN_VIDEO+WATCH_COLUMN+CHAT_FIT']);
    const { log } = JSON.parse(diagnostics.exportCompact('summary')).details;
    assert.deepEqual(Object.keys(log).sort(), [
        'channelRow', 'chatCard', 'chatToggle', 'descriptionToggle', 'detailsCard', 'landscapeCards', 'titleText'
    ], 'each one is connected');
    const { stages } = JSON.parse(diagnostics.exportCompact('width'));
    assert.deepEqual([stages.before.scrollWidth, stages.after.scrollWidth, stages.withdrawn], [435, 411, 'NOT_OBSERVED']);
    browser.setFullscreen(page.document);
    assert.deepEqual(primary.attributes, {});
});
