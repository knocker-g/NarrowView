// The readings of the player's controls in the trial build, on synthetic elements: that
// each kind of trouble is told apart, that nothing else is done, and that one copy holds
// what matters. What real styles do was tried in Chrome, not here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { FakeElement, createBrowser } = require('./fixtures/fake-browser.js');
const { createFullscreenPage } = require('./fixtures/fullscreen-page.js');
const { SELECTORS } = require('../src/youtube-adapter.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');
const READS = 'diagnostic/control-reads.js';
const LOG = 'diagnostic/control-log.js';
const { js: TRIAL } = JSON.parse(read('trial/manifest.json')).content_scripts[1];
const PRODUCT = JSON.parse(read('manifest.json')).content_scripts[0].js;
const load = (file, window) => vm.runInContext(read(file), vm.createContext({ window }), { filename: file });

function element(tag, classes, rect, children = [], { id = '', computed, attributes = {}, text } = {}) {
    const made = new FakeElement(tag, { id, classes, rect, children, attributes: { ...attributes, ...(classes.length && { class: classes.join(' ') }) } });
    if (computed) made.computed = computed;
    made.textContent = text ?? '';
    return made;
}
FakeElement.prototype.getAttributeNames ??= function getAttributeNames() { return Object.keys(this.attributes); };

// Fullscreen with the chat at the right: rects are [top, left, width, height].
function createPlayer() {
    const button = (name, left, options) => element('button', [`ytp-${name}-button`, 'ytp-button'], [360, left, 48, 48], [], options);
    const play = button('play', 12);
    const exit = button('fullscreen', 460);
    const right = element('div', ['ytp-right-controls'], [360, 400, 110, 48], [button('settings', 410), exit], { computed: { display: 'flex' } });
    const controls = element('div', ['ytp-chrome-controls'], [350, 12, 497, 60], [play, right], { computed: { display: 'flex' } });
    const bar = element('div', ['ytp-chrome-bottom'], [340, 12, 497, 70], [controls], { computed: { position: 'absolute' }, attributes: { style: 'width: 497px; left: 12px;' } });
    const label = (text) => element('div', ['ytp-menuitem-label'], [200, 300, 100, 30], [], { text });
    const menu = element('div', ['ytp-popup', 'ytp-settings-menu'], null, [label('SECRETTEXT')]);
    const video = element('video', ['html5-main-video'], [36, 0, 521, 375]);
    const player = element('div', ['html5-video-player', 'ytp-delhi-modern', 'SECRET-class'], [36, 0, 521, 375], [video, menu, bar],
        { id: 'movie_player', computed: { overflowX: 'hidden', overflowY: 'hidden', position: 'relative' } });
    const iframe = element('iframe', [], [60, 521, 402, 351], [], { id: 'chatframe' });
    const chat = element('ytd-live-chat-frame', [], [60, 521, 402, 351], [iframe], { id: 'chat', computed: { marginTop: '12px', borderTopLeftRadius: '12px' } });
    const playlist = element('ytd-playlist-panel-renderer', [], [420, 521, 402, 60], [], { id: 'playlist' });
    const side = element('div', [], [36, 521, 402, 600], [element('div', [], [60, 521, 402, 351], [chat], { id: 'chat-container' }), playlist],
        { id: 'secondary-inner', computed: { display: 'block' } });
    const outer = element('ytd-player', [], [30, 0, 530, 390], [player], { id: 'ytd-player' });
    const root = element('ytd-watch-flexy', [], [0, 0, 923, 1000], [outer, side], { attributes: { 'video-id': 'AAAAAAAAAAA' } });
    const browser = createBrowser({ href: 'https://www.youtube.com/watch?v=AAAAAAAAAAA&list=PLsecret', root, width: 923, height: 411 });
    const { window, document } = browser;
    Object.assign(document.documentElement, { clientWidth: 923, clientHeight: 411 });
    const covering = [];
    const all = () => root.querySelectorAll('*').filter((one) => one.rect);
    document.elementsFromPoint = (x, y) => [...covering, ...all().reverse()].filter(({ rect: [top, left, width, height] }) =>
        x >= left && x < left + width && y >= top && y < top + height);
    load(READS, window);
    const reads = window.YouTubeNarrowViewControlReads.createControlReads({
        window, selectors: SELECTORS, isOwnOverlay: ({ id }) => id === 'ynv-diagnostic-host',
        adapter: { resolve: (name) => (name === 'watchRoot' ? { element: root } : null), readFullscreenKind: () => 'DOCUMENT' }
    });
    return { window, root, player, outer, bar, right, exit, play, menu, label, chat, iframe, playlist, side, covering, reads, read: () => structuredClone(reads.read()) };
}

test('every kind of trouble with the button that leaves fullscreen has a verdict of its own', () => {
    const layer = (classes, id = '') => element('div', classes, [0, 0, 923, 411], [], { id });
    const cases = [
        ['OK', () => {}],
        ['ABSENT', ({ exit }) => exit.detach()],
        ['HIDDEN:opacity@ytp-chrome-bottom', ({ bar }) => { bar.computed.opacity = '0'; }],
        ['HIDDEN:display@ytp-fullscreen-button+display@ytp-chrome-bottom', ({ bar, exit }) => {
            exit.computed = { display: 'none' };
            bar.computed.display = 'none';
            exit.rect = null;
        }],
        ['HIDDEN:not-rendered', ({ exit }) => { exit.rect = null; }],
        ['HIDDEN:visibility@ytp-right-controls', ({ exit, right }) => { exit.computed = right.computed = { visibility: 'hidden' }; }],
        ['NO_SIZE', ({ exit }) => exit.place([360, 460, 0, 48])],
        ['OUTSIDE_VIEW', ({ exit }) => exit.place([420, 460, 48, 48])],
        ['CLIPPED:html5-video-player', ({ exit }) => exit.place([360, 600, 48, 48])],
        ['NO_POINTER:ytp-right-controls', ({ exit, right }) => { exit.computed = right.computed = { pointerEvents: 'none' }; }],
        ['COVERED:ytp-cued-thumbnail-overlay', ({ covering }) => covering.push(layer(['ytp-cued-thumbnail-overlay']))],
        ['COVERED:div', ({ covering }) => covering.push(layer(['SECRET-class'], 'SECRET-id'))],
        ['OK', ({ covering }) => covering.push(layer([], 'ynv-diagnostic-host'))],
        ['PARTLY:iframe#chatframe', ({ exit, chat, iframe }) => {
            exit.place([360, 490, 48, 48]);
            chat.place([60, 520, 402, 351]);
            iframe.place([60, 520, 402, 351]);
        }]
    ];
    for (const [verdict, prepare] of cases) {
        const page = createPlayer();
        prepare(page);
        const { exit, targets } = page.read();
        assert.equal(exit, verdict);
        assert.equal(targets.exit[0], verdict);
        if (verdict.includes('ABSENT')) assert.equal(targets.play[0], 'OK', 'the others are told all the same');
    }
});

test('it tells how often there is one, whether it was replaced, and what styles could do', () => {
    const page = createPlayer();
    const first = page.read().targets;
    assert.deepEqual(first.exit, ['OK', [460, 360, 48, 48], 'SSSSS', 'flex']);
    assert.deepEqual([first.bar[3], first.overflow], ['placed!width,left', ['ABSENT']]);
    const again = element('button', ['ytp-fullscreen-button'], [360, 460, 48, 48], [], { attributes: { 'aria-disabled': 'true', 'aria-expanded': 'false' } });
    page.exit.detach();
    page.right.append(again);
    page.right.append(element('button', ['ytp-fullscreen-button'], null));
    assert.deepEqual(page.read().targets.exit.at(-1), { count: '1/2', swaps: 1, open: false, disabled: true });
    assert.equal(page.read().targets.exit.at(-1).swaps, 1, 'once');
    const { boxes, chain } = page.read();
    assert.deepEqual(boxes.player, [0, 36, 521, 375], 'the player, not the box around it');
    assert.ok(chain.some((line) => line.startsWith('html5-video-player 0,36,521,375 over-hidden')), chain.join('\n'));
});

test('a box cuts only what is placed in it', () => {
    const page = createPlayer();
    const { bar, player } = page;
    // Narrow and cutting, but the bar is placed in the player around it.
    const between = element('div', [], [36, 0, 100, 375], [], { computed: { overflowX: 'hidden', overflowY: 'hidden', position: 'static' } });
    bar.detach();
    player.append(between);
    between.append(bar);
    assert.equal(page.read().exit, 'OK');
    between.computed.position = 'relative';
    assert.equal(page.read().exit, 'CLIPPED:div');
});

test('the menu, the chat and its relation to the playlist are told by fixed words', () => {
    const page = createPlayer();
    assert.deepEqual([page.read().menu, page.read().chat], ['CLOSED', 'OPEN']);
    page.menu.place([100, 300, 200, 200]);
    assert.equal(page.read().menu, 'ROOT');
    page.menu.append(element('button', ['ytp-panel-back-button'], [100, 300, 30, 30]));
    page.menu.append(page.label('1.5'));
    assert.equal(page.read().menu, 'OTHER_SUBMENU');
    ['0.25', '2'].forEach((text) => page.menu.append(page.label(text)));
    assert.equal(page.read().menu, 'SPEED');

    const { chatFrame, relation } = page.read();
    assert.deepEqual([chatFrame.toView, chatFrame.fromPlayer, chatFrame.around], [[60, 0, 0, 521], 0, [{ box: 'ytd-live-chat-frame#chat', margin: [12, 0, 0, 0] }]]);
    assert.deepEqual([relation.relation, relation.parent, relation.byStyle], ['SAME_PARENT_BOX', 'div#secondary-inner', 'PARENT_IS_NO_FLEX']);
    page.side.computed = { display: 'flex', flexDirection: 'column' };
    assert.deepEqual([page.read().relation.byStyle, page.read().relation.direction], ['ORDER_WORKS', 'column']);
    page.playlist.detach();
    page.chat.append(page.playlist);
    assert.equal(page.read().relation.relation, 'NESTED');
    page.playlist.detach();
    assert.equal(page.read().relation.relation, 'ONLY_CHAT');
    page.chat.attributes.collapsed = '';
    assert.equal(page.read().chat, 'COLLAPSED');
    page.chat.rect = null;
    assert.deepEqual([page.read().chat, page.read().chatFrame], ['HIDDEN', 'HIDDEN:not-rendered'], 'which is not the same as none');
    page.chat.detach();
    assert.deepEqual([page.read().chat, page.read().chatFrame], ['NONE', 'ABSENT']);
});

test('no words, names or ids of the page get into it', () => {
    const page = createPlayer();
    page.menu.place([100, 300, 200, 200]);
    page.right.append(element('button', ['SECRET-button'], [360, 300, 48, 48], [], { id: 'SECRET-id', text: 'SECRETTEXT' }));
    page.right.append(element('button', ['ytp-mystery-button'], [360, 300, 48, 48], [], { text: 'SECRETTEXT' }));
    const sample = page.read();
    assert.deepEqual(sample.unknown.map((line) => line.split(' ')[0]).sort(), ['other', 'ytp-mystery-button']);
    assert.doesNotMatch(JSON.stringify(sample), /SECRET|AAAAAAAAAAA|youtube\.com/);
    assert.equal(page.reads.nameOf(page.right.children.at(-1)), 'bar');
    assert.deepEqual([page.reads.nameOf(page.exit), page.reads.nameOf(page.iframe), page.reads.nameOf(page.root), page.reads.nameOf(null)],
        ['exit', 'CHAT', 'ELSEWHERE', 'NONE']);
});

test('one that cannot be read takes nothing else with it, and without a player there is still an answer', () => {
    const page = createPlayer();
    page.play.getBoundingClientRect = () => { throw new Error('SECRET'); };
    const { targets } = page.read();
    assert.deepEqual([targets.play[0], targets.exit[0]], ['UNREADABLE', 'OK']);
    page.outer.detach();
    const { controls, exit, chain, chat } = page.read();
    assert.deepEqual([controls, exit, chain, chat], ['NO_PLAYER', 'ABSENT', [], 'OPEN']);
});

test('the sources only read: no write, event, timer, request, storage, or way into the chat', () => {
    for (const file of [READS, LOG]) {
        for (const pattern of [
            /setTimeout|setInterval|requestAnimationFrame|Observer/, /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|\bchrome\./,
            /localStorage|sessionStorage|indexedDB|cookie/, /contentDocument|contentWindow|postMessage/,
            /\.click\(|dispatchEvent|preventDefault|stopPropagation|\.focus\(|scrollTo|scrollBy|scrollIntoView/,
            /setAttribute|removeAttribute|toggleAttribute|classList|\.style\b|innerHTML|append|remove\(|insertBefore|replaceWith/,
            /\.play\(|\.pause\(|currentTime|playbackRate|muted|requestFullscreen|exitFullscreen/, /location|document\.title|error\.(message|stack)/
        ]) assert.doesNotMatch(read(file), pattern, `${file}: ${pattern}`);
        assert.ok(TRIAL.includes(file) && !PRODUCT.includes(file), file);
    }
    assert.equal(read(READS).match(/textContent/g).length, 1, 'only to know the menu of speeds');
});

// --- the log and its copy ---

function createLog() {
    const window = {};
    load(LOG, window);
    return window.YouTubeNarrowViewControlLog;
}
const transition = (limit) => JSON.stringify({ kind: 'transition', rows: 'x'.repeat(Math.max(0, Math.min(5000, limit - 60))) });

test('a failure is not lost when it works again, and states are numbered in their order', () => {
    const { createControlLog } = createLog();
    const log = createControlLog();
    const page = createPlayer();
    log.record(1, 'MEASUREMENT', 'ON', page.read(), 1);
    page.exit.place([360, 600, 48, 48]);
    log.record(2, 'MEASUREMENT', 'ON', page.read(), 5);
    page.exit.place([360, 460, 48, 48]);
    log.record(3, 'BEFORE_PANEL', 'ON', page.read(), 2);
    const { samples, events, slowestMs } = structuredClone(log.describe());
    assert.deepEqual(samples.map(({ no, t, count }) => [no, t, count]), [[2, 2, 1], [1, 3, 2]]);
    assert.ok(samples[0].state.endsWith('EXIT_CLIPPED:html5-video-player'));
    assert.deepEqual([events.map(([, , no]) => no), slowestMs], [[1, 2, 1], 5]);
});

test('one copy is never too long, is always readable, and keeps both modes whatever else was seen', () => {
    const { LIMIT, createControlLog, exportControls } = createLog();
    const log = createControlLog();
    const page = createPlayer();
    const menus = ['CLOSED', 'ROOT', 'SPEED', 'OTHER_SUBMENU'];
    log.record(0, 'BEFORE_PANEL', 'OFF', page.read(), 1);
    for (let index = 0; index < 60; index += 1) {
        const sample = page.read();
        for (const row of Object.values(sample.targets)) row.push({ swaps: index, cuts: [{ by: 'html5-video-player', excess: [index, 1, 2, 3] }] });
        log.record(index, 'BEFORE_PANEL', 'ON', { ...sample, menu: menus[index % 4], expanded: index % 3 === 0, chain: [`div ${index}`, 'x'.repeat(400)] }, 1);
        log.note(index, 'click', 'exit');
    }
    for (const limit of [LIMIT, 5000, 3000]) {
        const text = exportControls(log, { build: 'P6-1-0123456789' }, transition, limit);
        assert.ok(text.length <= limit, String(text.length));
        const { samples, omitted, status } = JSON.parse(text);
        assert.deepEqual([status, samples?.length === 12 || omitted.length > 0], ['OBSERVED', true]);
        if (limit === LIMIT) assert.deepEqual(samples.slice(0, 2).map(({ state }) => state.split('|')[0]), ['ON', 'OFF']);
    }
    const empty = JSON.parse(exportControls(createControlLog(), {}, transition));
    assert.deepEqual([empty.status, empty.samples], ['NOT_OBSERVED', []]);
});

// --- the trial build as a whole ---

function startTrial() {
    const page = createFullscreenPage();
    page.lifecycle.destroy();
    const { window } = page;
    let clock = 0;
    let diagnostics = null;
    let controls = null;
    window.performance = { now: () => (clock += 1) };
    window.YouTubeNarrowViewDiagnosticPanel = { connect(collector, given) { diagnostics = collector; controls = given; }, setBoot() {}, refresh() {} };
    page.document.querySelectorAll('*').forEach((one) => { one.getAttributeNames ??= FakeElement.prototype.getAttributeNames; });
    const context = vm.createContext({ window, URL, structuredClone });
    TRIAL.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    page.settle();
    page.enter();
    page.wait();
    return { ...page, diagnostics, controls, copy: () => JSON.parse(controls.exportControls({ build: 'P6-1-0123456789' })) };
}

test('turned off, everything is taken back while it goes on being read, and on again it is as before', () => {
    const page = startTrial();
    assert.equal(page.isApplied(), true);
    const box = JSON.stringify(page.box());
    const { style: _, ...own } = page.video.attributes;
    assert.equal(page.controls.toggleCorrections(), true);
    page.wait();
    assert.equal(page.isApplied(), false);
    assert.doesNotMatch(JSON.stringify(page.video.attributes), /ynv/);
    page.window.emit('resize');
    page.wait();
    page.controls.readBeforePanel();
    const off = page.copy();
    assert.deepEqual([off.corrections.mode, off.corrections.meaning, off.corrections.picture],
        ['OFF', 'CORRECTIONS_OFF_BUT_EXTENSION_RUNNING', 'RELEASED:comparison-off']);
    assert.deepEqual(off.corrections.marksLeft.OFF, {});
    assert.equal(off.transition.live.gate, 'comparison-off');
    assert.equal(page.controls.toggleCorrections(), false);
    page.wait();
    assert.deepEqual([page.isApplied(), JSON.stringify(page.box())], [true, box]);
    assert.ok(Object.keys(own).every((name) => name in page.video.attributes));
    page.controls.readBeforePanel();
    const on = page.copy();
    assert.deepEqual([...new Set(on.samples.map(({ state }) => state.split('|')[0]))].sort(), ['OFF', 'ON']);
    assert.deepEqual(on.events.filter(([, kind]) => kind === 'corrections').map(([, , mode]) => mode), ['OFF', 'ON']);
    assert.equal(on.corrections.marksLeft.ON['data-ynv-fullscreen-fit'], 1);
});

test('reading causes no measurement, and one that fails reaches neither the page nor a correction', () => {
    const page = startTrial();
    const measured = page.lifecycle.getStatus();
    const runtime = page.window.YouTubeNarrowViewRuntime.getStatus();
    page.controls.readBeforePanel();
    page.browser.emitDocument('click', page.video);
    page.browser.emitDocument('click', page.video);
    assert.deepEqual([page.browser.frames.size, page.browser.timers.size], [0, 0]);
    assert.equal(page.window.YouTubeNarrowViewRuntime.getStatus().revision, runtime.revision);
    assert.deepEqual(page.lifecycle.getStatus(), measured);
    assert.ok(page.copy().events.some(([, kind]) => kind === 'click'));

    const { documentElement } = page.document;
    Object.defineProperty(page.document, 'documentElement', { configurable: true, get() { throw new Error('SECRET'); } });
    page.browser.emitDocument('click', page.video);
    Object.defineProperty(page.document, 'documentElement', { configurable: true, writable: true, value: documentElement });
    const copy = page.copy();
    assert.ok(copy.failedReads > 0);
    assert.doesNotMatch(JSON.stringify(copy), /SECRET|AAAAAAAAAAA|youtube\.com/);
    page.window.emit('resize');
    page.wait();
    assert.equal(page.isApplied(), true);
});
