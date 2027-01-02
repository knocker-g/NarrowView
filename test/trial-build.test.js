const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../scripts/build-diagnostic.js');
const { build: buildProduct } = require('../scripts/build-product.js');
const { build: buildProductTrial } = require('../scripts/build-product-trial.js');
const { LIMIT } = require('../src/compact-export.js');
const { FakeElement, watchRoot, createBrowser, allowWrites } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');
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
    const { buildId, files, zip } = build('P6-7E-R10');
    assert.ok(zip.equals(build('P6-7E-R10').zip));
    assert.match(buildId, /^P6-7E-R10-[0-9a-f]{10}$/);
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
    assert.equal(browser.runTimers(), 2, 'one for all corrections in fullscreen, one to look at the panel');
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
    assert.equal(browser.timers.size, 1, 'its own look at where everything is, once');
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
    page.wait(10, 14); // one timer for each correction outside of fullscreen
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

// The assembled trial or product on the fullscreen page, playing a playlist.
function startOnFullscreenPage(files) {
    const page = createFullscreenPage();
    page.lifecycle.destroy();
    const { window } = page;
    let clock = 0;
    let diagnostics = null;
    let controls = null;
    window.performance = { now: () => (clock += 1) };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(collector, given) { diagnostics = collector; controls = given; }, setBoot() {}, refresh() {}
    };
    page.root.append(new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist' }));
    const context = vm.createContext({ window, URL, structuredClone });
    files.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    const go = (id) => {
        page.browser.navigate(`https://www.youtube.com/watch?v=${id.repeat(11)}&list=PLsecret`);
        page.root.attributes['video-id'] = id.repeat(11);
        page.settle();
    };
    go('A');
    page.enter();
    page.wait();
    assert.ok(page.isApplied());
    return { ...page, go, diagnostics, controls, readLog: () => JSON.parse(diagnostics.exportCompact('transition')) };
}

test('the trial observes exactly what the product does', () => {
    const observed = (files) => {
        const page = startOnFullscreenPage(files);
        const tell = ({ tag, id }) => `${tag}#${id}`;
        return JSON.stringify({
            resize: [...page.browser.observers.resize].map(({ targets }) => [...targets.keys()].map(tell).sort()),
            mutation: [...page.browser.observers.mutation].flatMap(({ targets }) => [...targets].map(([target, options]) => [tell(target), options]))
        });
    };
    const expected = observed(product.content_scripts[0].js);
    assert.equal(observed(runtime.js), expected);
    assert.ok(expected.includes('movie_player'));
});

test('the transition copy tells what was missed, without repairing it by looking', () => {
    const page = startOnFullscreenPage(runtime.js);
    page.go('B');
    page.document.topmost = page.player;
    page.wait(); // all checks are over
    page.arrange(); // without a word
    page.browser.emitDocument('playing', page.video);
    const measured = page.lifecycle.getStatus();
    page.controls.readBeforePanel();
    assert.deepEqual([page.isApplied(), page.browser.frames.size, page.browser.timers.size], [false, 0, 0]);
    assert.deepEqual(page.lifecycle.getStatus(), measured);
    const text = page.diagnostics.exportCompact('transition', { build: 'P6-1-0123456789' });
    assert.ok(text.length <= LIMIT);
    assert.doesNotMatch(text, /AAAAAAAAAAA|BBBBBBBBBBB|PLsecret|youtube\.com/);
    const { status, navigations, live, rows } = JSON.parse(text);
    assert.deepEqual([status, navigations], ['OBSERVED', 1]);
    assert.deepEqual([live.changedWithoutEvent, live.gate, live.start, live.top], [['start', 'top'], null, null, 'CHAT']);
    assert.deepEqual([live.id, live.correction, live.marks, live.pageInSync], ['MATCH', 'BLOCKED:topmost:PLAYER', 'NONE', true]);
    const after = rows.slice(rows.findIndex(({ nav }) => nav));
    assert.deepEqual(after[0].fs, 'DOCUMENT');
    const view = after.findLast(({ by }) => by);
    assert.deepEqual([view.start, view.top, view.n], ['topmost:PLAYER', 'PLAYER', 2]);
    assert.deepEqual(view.by, ['quiet-check']);
    assert.equal(after.at(-1).media, 'playing');
});

test('the transition copy tells which measurement has brought it back, and other ends', () => {
    const page = startOnFullscreenPage(runtime.js);
    page.go('B');
    page.document.topmost = page.player;
    page.settle();
    page.browser.runTimers();
    page.settle();
    page.arrange();
    page.wait();
    assert.ok(page.isApplied());
    let { rows } = page.readLog();
    const found = rows.findLastIndex(({ start, by }) => by && start === null && by.includes('quiet-check'));
    assert.equal(rows[found + 1].did, 'APPLIED:unconfirmed');
    page.controls.readBeforePanel();
    assert.equal(page.readLog().live.marks, 'COMPLETE');

    page.video.attributes.style = 'width: 732px;';
    page.window.emit('resize');
    page.wait();
    page.controls.readBeforePanel();
    const lost = page.readLog();
    assert.match(lost.live.correction, /^CONFLICT:/);
    assert.ok(lost.rows.some(({ did }) => /^CONFLICT:/.test(did)));

    for (let count = 0; count < 40; count += 1) page.go(count % 2 ? 'C' : 'D');
    const full = page.readLog();
    assert.ok(full.rows.length <= 32 && full.dropped > 0);
    page.exit();
    page.wait();
    const { length } = page.readLog().rows;
    page.window.emit('resize');
    page.wait();
    assert.equal(page.readLog().rows.length, length, 'the normal page is not recorded');
});

test('the product trial is the product without diagnosis, apart from its name and version', () => {
    const { buildId, files, zip } = buildProductTrial();
    assert.ok(zip.equals(buildProductTrial().zip));
    assert.match(buildId, /^P6-7E-R10-product-[0-9a-f]{10}$/);
    const [[, manifest], ...rest] = files;
    const [, ...released] = buildProduct().files;
    assert.deepEqual(rest.map(([name]) => name), released.map(([name]) => name));
    rest.forEach(([name, data], index) => assert.ok(data.equals(released[index][1]), name));
    assert.ok(rest.every(([name]) => !/^(diagnostic|trial)\//.test(name)));
    const { name, version, version_name: shown, ...same } = JSON.parse(manifest);
    const { name: _, version: released_, ...expected } = product;
    assert.deepEqual(same, expected);
    assert.deepEqual([version, shown], [trial.version, buildId]);
    assert.notEqual(name, product.name);
    assert.notEqual(version, released_);
    // The trial with diagnosis corrects with the same bytes.
    const diagnosed = new Map(build('P6-7E-R10').files);
    for (const [file, data] of rest.filter(([file]) => /^src\/(?!content\.js)/.test(file))) {
        assert.ok(diagnosed.get(file)?.equals(data), file);
    }
});
