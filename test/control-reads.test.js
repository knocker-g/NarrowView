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
const LAYOUT = 'diagnostic/layout-reads.js';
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
    load(LAYOUT, window);
    const adapter = { resolve: (name) => ({ watchRoot: { element: root }, player: { element: player } }[name] ?? null), readFullscreenKind: () => page.kind };
    const reads = window.YouTubeNarrowViewControlReads.createControlReads({
        window, selectors: SELECTORS, isOwnOverlay: ({ id }) => id === 'ynv-diagnostic-host',
        adapter
    });
    const layout = window.YouTubeNarrowViewLayoutReads.createLayoutReads({ window, adapter, tools: reads.tools });
    const page = { kind: 'DOCUMENT', document, readLayout: () => structuredClone(layout.read()), window, root, player, outer, bar, right, exit, play, menu, label, chat, iframe, playlist, side, covering, reads, read: () => structuredClone(reads.read()) };
    return page;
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

test('controls that lie on each other are told as pairs, and not a box with what is in it', () => {
    const page = createPlayer();
    const overlaps = () => page.read().overlaps;
    assert.deepEqual(overlaps(), []);
    const grid = page.player.append(element('button', ['ytp-fullscreen-grid-expand-button', 'ytp-button'], [360, 50, 48, 48]));
    assert.deepEqual(overlaps(), ['play+gridOpen 10x48']);
    page.play.append(element('div', ['ytp-time-display'], [360, 20, 20, 48])); // within the other
    assert.deepEqual(overlaps(), ['play+gridOpen 10x48']);
    grid.computed = { visibility: 'hidden' };
    assert.deepEqual(overlaps(), [], 'not seen');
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

    const { chatFrame } = page.read();
    const { relation } = page.readLayout();
    assert.deepEqual([chatFrame.toView, chatFrame.fromPlayer, chatFrame.around], [[60, 0, 0, 521], 0, [{ box: 'ytd-live-chat-frame#chat', margin: [12, 0, 0, 0] }]]);
    assert.deepEqual([relation.relation, relation.parent, relation.byStyle], ['SAME_PARENT_BOX', 'div#secondary-inner', 'PARENT_IS_NO_FLEX']);
    page.side.computed = { display: 'flex', flexDirection: 'column' };
    assert.deepEqual([page.readLayout().relation.byStyle, page.readLayout().relation.direction], ['ORDER_WORKS', 'column']);
    page.playlist.detach();
    page.chat.append(page.playlist);
    assert.equal(page.readLayout().relation.relation, 'NESTED');
    page.playlist.detach();
    assert.equal(page.readLayout().relation.relation, 'ONLY_CHAT');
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
    assert.equal(page.reads.nameOf(page.right.children.at(-1)), 'right');
    page.root.attributes.theater = 'SECRET';
    assert.doesNotMatch(JSON.stringify(page.readLayout()), /SECRET|AAAAAAAAAAA|youtube\.com/);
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
    for (const file of [READS, LAYOUT, LOG]) {
        for (const pattern of [
            /setTimeout|setInterval|requestAnimationFrame|Observer/, /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|\bchrome\./,
            /localStorage|sessionStorage|indexedDB|cookie/, /contentDocument|contentWindow|postMessage/,
            /\.click\(|dispatchEvent|preventDefault|stopPropagation|\.focus\(|scrollTo\b|scrollTop\s*=[^=]|scrollBy|scrollIntoView/,
            /setAttribute|removeAttribute|toggleAttribute|classList|\.style\b|innerHTML|append|remove\(|insertBefore|replaceWith/,
            /\.play\(|\.pause\(|currentTime|playbackRate|muted|requestFullscreen|exitFullscreen/, /location|document\.title|error\.(message|stack)/
        ]) assert.doesNotMatch(read(file), pattern, `${file}: ${pattern}`);
        assert.ok(TRIAL.includes(file) && !PRODUCT.includes(file), file);
    }
    assert.equal(read(READS).match(/textContent/g).length, 1, 'only to know the menu of speeds');
});

// --- the page around the player ---

// As the device showed it: upright, in theatre mode, with the chat open.
function turnUpright(page) {
    Object.assign(page.document.documentElement, { clientWidth: 411, clientHeight: 454, scrollWidth: 411 });
    page.kind = 'NONE';
    Object.assign(page.root.attributes, { theater: '', 'fixed-panels': '', 'is-single-column': '', 'live-chat-present-and-expanded': '' });
    page.player.place([56, 0, 9, 240]);
    page.player.children[0].place([173, 0, 9, 5]);
    page.chat.place([56, 9, 402, 398]);
    page.iframe.place([56, 9, 402, 398]);
    page.chat.computed = { position: 'fixed' };
    return page;
}

test('a chat that is placed beside the player upright is told, with what the page says about it', () => {
    const page = turnUpright(createPlayer());
    const { place, view, problems, flags, boxes, chat, chatState } = page.readLayout();
    assert.deepEqual([place, view, chatState], ['PORTRAIT', [411, 454], 'OPEN']);
    assert.deepEqual([boxes.player, boxes.video, boxes.chat], [[0, 56, 9, 240], [0, 173, 9, 5], [9, 56, 402, 398]]);
    assert.deepEqual(problems, ['PLAYER_NARROW', 'CHAT_BESIDE_PLAYER', 'CHAT_FIXED']);
    assert.deepEqual(flags, ['theater', 'is-single-column', 'fixed-panels', 'live-chat-present-and-expanded']);
    assert.equal(chat.position, 'fixed');
    assert.ok(chat.path[0].startsWith('div#chat-container '), chat.path[0]);

    page.chat.attributes.collapsed = '';
    page.player.place([56, 0, 411, 240]);
    assert.deepEqual(page.readLayout().problems, [], 'closed, it is in nobody\'s way');
    delete page.chat.attributes.collapsed;
    page.chat.computed = {};
    page.chat.place([296, 0, 411, 600]);
    assert.deepEqual(page.readLayout().problems, [], 'below the player it may go on beneath the view');
    page.root.detach();
    assert.equal(page.readLayout().boxes.bleed, null);
});

test('in fullscreen the same reading tells how far the chat goes beyond the view, and is not alarmed otherwise', () => {
    const page = createPlayer();
    page.document.documentElement.scrollWidth = 923;
    page.chat.place([24, 521, 402, 596]);
    assert.deepEqual([page.readLayout().place, page.readLayout().problems], ['FS', ['CHAT_BELOW_VIEW:209', 'CHAT_GAP_ABOVE:24']]);
    page.chat.place([0, 521, 402, 411]);
    assert.deepEqual(page.readLayout().problems, []);
});

test('the right end of the bar and the width that the page gave it are told together', () => {
    const page = createPlayer();
    Object.assign(page.window, { innerWidth: 923, innerHeight: 411, outerWidth: 923, outerHeight: 411 });
    page.window.navigator = { userAgent: 'Mozilla/5.0 (Linux; Android 10; SECRET) Chrome/1' };
    page.bar.attributes.style = 'width: 899px; left: 12px;';
    page.bar.place([340, 12, 899, 70]);
    page.right.place([360, 800, 110, 48]);
    page.exit.place([360, 859, 48, 48]);
    const { sizes, targets } = page.read();
    assert.deepEqual(sizes, { player: 521, bar: 899, barWritten: 899, right: 110, inner: [923, 411], outer: [923, 411], agent: 'android+chrome' });
    assert.deepEqual([...page.window.YouTubeNarrowViewControlReads.RIGHT], ['right', 'subtitles', 'autonav', 'settings', 'size', 'expand', 'overflow', 'exit']);
    assert.deepEqual([targets.right[0], targets.exit[0]], ['CLIPPED:html5-video-player', 'CLIPPED:html5-video-player']);
    const before = page.reads.readSignature();
    assert.equal(page.reads.readSignature(), before);
    page.player.attributes.class += ' ytp-autohide';
    assert.notEqual(page.reads.readSignature(), before);
});

test('within one reading each box is asked once, and nothing is remembered for the next one', () => {
    const page = createPlayer();
    let asked = 0;
    const { getComputedStyle } = page.window;
    const seen = new Map();
    page.window.getComputedStyle = (box, ...rest) => {
        asked += 1;
        seen.set(box, (seen.get(box) ?? 0) + 1);
        return getComputedStyle(box, ...rest);
    };
    let lists = 0;
    const { elementsFromPoint } = page.document;
    page.document.elementFromPoint = (x, y) => elementsFromPoint(x, y)[0] ?? null;
    page.document.elementsFromPoint = (...point) => { lists += 1; return elementsFromPoint(...point); };
    page.read();
    assert.ok(asked > 0 && Math.max(...seen.values()) === 1, String(asked));
    assert.equal(lists, 0, 'only the topmost one is asked for');
    page.bar.computed.opacity = '0';
    assert.equal(page.read().exit, 'HIDDEN:opacity@ytp-chrome-bottom');
    page.play.getBoundingClientRect = () => { throw new Error('SECRET'); };
    page.read();
    page.bar.computed.opacity = '1';
    assert.equal(page.read().exit, 'OK', 'also after one that failed');
});

test('the marks that are asked for are all that the corrections write', () => {
    const page = createPlayer();
    const { OWN_MARKS } = page.window.YouTubeNarrowViewControlReads;
    const written = fs.readdirSync(path.join(repository, 'src')).flatMap((file) => read(`src/${file}`).match(/data-ynv-[a-z]+(?:-[a-z]+)*/g) ?? []);
    assert.deepEqual([...new Set(written)].filter((name) => !OWN_MARKS.includes(name)), []);
    page.chat.attributes['data-ynv-chat-fit'] = 'active';
    page.chat.attributes.style = '--ynv-chat-height: 1px';
    assert.deepEqual(structuredClone(page.reads.readOwnMarks()), { 'chat-fit': 1, values: 1 });
});

// --- the log and its copies ---

function createLog() {
    const window = {};
    load(LOG, window);
    return window.YouTubeNarrowViewControlLog;
}
const RIGHT = ['right', 'subtitles', 'settings', 'exit'];
// A history of transitions that would take everything it can get.
const exportTransition = (limit) => JSON.stringify({ kind: 'transition', rows: 'x'.repeat(limit - 40) });
const ALL = ['layout', 'controls', 'transition'];
const copyOf = (log, exportLog, purposes = ALL) => exportLog(log, { build: 'P6-2-0123456789' }, { purposes, right: RIGHT, exportTransition });
const head = (t, mode = 'ON', phase = 'FIRST') => ({ t, cause: 'MEASUREMENT', mode, phase, corrections: { watchColumn: 'x'.repeat(60) } });

test('a failure is not lost when it works again, and states are numbered in their order', () => {
    const { createControlLog } = createLog();
    const log = createControlLog();
    const page = createPlayer();
    log.recordControls(head(1), page.read());
    page.exit.place([360, 600, 48, 48]);
    log.recordControls(head(2), page.read());
    page.exit.place([360, 460, 48, 48]);
    log.recordControls(head(3), page.read());
    log.cost('controls', 1);
    log.cost('controls', 5);
    const { controls, events, costMs } = structuredClone(log.describe());
    assert.deepEqual(controls.map(({ no, t, n }) => [no, t, n]), [[2, 2, 1], [1, 3, 2]]);
    assert.ok(controls[0].state.endsWith('EXIT_CLIPPED:html5-video-player'));
    assert.deepEqual([events, costMs], [[[1, 'controls', 1], [2, 'controls', 2], [3, 'controls', 1]], { controls: [2, 6, 5] }]);
});

test('what matters is in the copy, however much else has been seen since', () => {
    const { LIMITS, MAX_READINGS, createControlLog, exportLog } = createLog();
    const log = createControlLog();
    const upright = turnUpright(createPlayer());
    log.recordLayout(head(1), upright.readLayout());
    log.recordLayout(head(2, 'OFF'), upright.readLayout());
    const page = createPlayer();
    page.exit.place([360, 600, 48, 48]);
    log.recordControls(head(3), page.read());
    log.recordControls(head(4, 'OFF'), page.read());
    page.exit.place([360, 460, 48, 48]);
    const long = (sample, index) => {
        for (const row of Object.values(sample.targets)) row.push({ swaps: index, cuts: [{ by: 'html5-video-player', excess: [index, 1, 2, 3] }] });
        return { ...sample, exit: `COVERED:x${index}`, chain: Array(16).fill(`div ${index} ${'x'.repeat(300)}`), unknown: Array(12).fill('y'.repeat(80)) };
    };
    for (let index = 0; index < 200; index += 1) {
        const fine = page.readLayout();
        log.recordLayout(head(10 + index, 'ON', 'AFTER_FS'), { ...fine, place: 'LANDSCAPE', problems: [], listState: `X${index}`, chat: { path: Array(8).fill('z'.repeat(300)) } });
        log.recordControls(head(10 + index), long(page.read(), index));
        log.note(index, 'click', 'exit');
    }
    const text = copyOf(log, exportLog);
    const { layout, controls, transition, events, dropped } = JSON.parse(text);
    assert.ok(text.length <= Object.values(LIMITS).reduce((sum, limit) => sum + limit, 0) + 2000, String(text.length));
    for (const [name, section] of [['layout', layout], ['controls', controls]]) {
        assert.ok(JSON.stringify(section).length <= LIMITS[name] + 100, name);
        assert.ok(section.readings.length >= 3 && section.left.readings > 0, `${name} ${section.readings.length}`);
        assert.ok(dropped[name] >= 200 - MAX_READINGS);
    }
    const uprights = layout.readings.filter(({ state }) => state.includes('PORTRAIT'));
    assert.deepEqual(uprights.map(({ state, problems }) => [state.split('|')[0], problems[0]]).sort(), [['OFF', 'PLAYER_NARROW'], ['ON', 'PLAYER_NARROW']]);
    assert.deepEqual(layout.readings.slice(0, 2), uprights, 'and they come first');
    assert.ok(layout.readings[0].chat.path.length, 'with what is around the chat');
    const off = controls.readings.find(({ state }) => state.startsWith('OFF'));
    assert.match(off.rightEnd.exit, /^CLIPPED:html5-video-player 600,360,48,48/);
    assert.ok(controls.readings.slice(0, 2).includes(off));
    assert.ok(events.length > 10 && transition.rows.length > 3000);
    assert.doesNotMatch(text, /"omitted"/);
});

test('trouble is kept among many that are fine in the same place, and comes before them', () => {
    const { LIMITS, createControlLog, exportLog } = createLog();
    const log = createControlLog();
    const page = createPlayer();
    page.document.documentElement.scrollWidth = 923;
    page.chat.place([24, 521, 402, 596]);
    log.recordLayout(head(1), page.readLayout());
    page.chat.place([0, 521, 402, 411]);
    const fine = page.readLayout();
    for (let index = 0; index < 60; index += 1) {
        log.recordLayout(head(10 + index), { ...fine, place: index % 2 ? 'FS' : 'PORTRAIT', listState: `X${index}` });
        log.note(index, 'click', 'x'.repeat(60));
    }
    const { layout, events } = JSON.parse(copyOf(log, exportLog, ['layout']));
    assert.deepEqual(layout.readings[0].problems, ['CHAT_BELOW_VIEW:209', 'CHAT_GAP_ABOVE:24']);
    assert.ok(events.length > 5 && JSON.stringify(events).length <= LIMITS.events);
    assert.ok(events.at(-1).startsWith('59 click'), 'the newest');
});

test('one reading that is too long by itself is still told, and purposes can be copied alone', () => {
    const { createControlLog, exportLog } = createLog();
    const log = createControlLog();
    const sample = createPlayer().read();
    log.recordControls(head(1), { ...sample, chain: ['x'.repeat(20000)], states: ['y'.repeat(12000)] });
    const one = JSON.parse(copyOf(log, exportLog, ['controls']));
    assert.deepEqual([one.controls.readings.length, one.controls.status, one.layout, one.transition], [1, 'OBSERVED', undefined, undefined]);
    assert.equal(one.controls.readings[0].chain, undefined);
    assert.ok(one.controls.left.details > 0);
    const empty = JSON.parse(copyOf(createControlLog(), exportLog));
    assert.deepEqual([empty.layout, empty.controls], [{ status: 'NOT_OBSERVED', readings: [] }, { status: 'NOT_OBSERVED', readings: [] }]);
});

// --- the trial build as a whole ---

function startTrial(prepare = () => {}, options = {}) {
    const page = createFullscreenPage(options);
    page.lifecycle.destroy();
    const { window } = page;
    prepare(window);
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
    return { ...page, diagnostics, controls, copy: () => JSON.parse(controls.exportEvidence({ build: 'P6-2-0123456789' }, ALL)) };
}

test('turned off, everything is taken back while it goes on being read, and on again it is as before', () => {
    const page = startTrial();
    assert.equal(page.isApplied(), true);
    const box = JSON.stringify(page.box());
    const { style: _, ...own } = page.video.attributes;
    assert.equal(page.controls.nextMode(), 'SIZE_ONLY');
    page.wait();
    assert.deepEqual([page.isApplied(), page.copy().meaning], [true, 'WITHOUT_THE_PLACES_OF_THE_CONTROLS'], 'only the places are off');
    assert.equal(page.controls.nextMode(), 'OFF');
    page.wait();
    assert.equal(page.isApplied(), false);
    assert.doesNotMatch(JSON.stringify(page.video.attributes), /ynv/);
    page.window.emit('resize');
    page.wait();
    page.controls.readBeforePanel();
    const off = page.copy();
    assert.deepEqual([off.mode, off.meaning, off.controls.readings.find(({ state }) => state.startsWith('OFF')).corrections.fullscreenVideo],
        ['OFF', 'CORRECTIONS_OFF_BUT_EXTENSION_RUNNING', 'RELEASED:comparison-off | BLOCKED:comparison-off']);
    assert.deepEqual(off.marksLeft.OFF, {});
    assert.equal(off.marksLeft.ON['fullscreen-fit'], 1, 'as it was right before');
    assert.equal(off.transition.live.gate, 'comparison-off');
    assert.equal(page.controls.nextMode(), 'ON');
    page.wait();
    assert.deepEqual([page.isApplied(), JSON.stringify(page.box())], [true, box]);
    assert.ok(Object.keys(own).every((name) => name in page.video.attributes));
    page.controls.readBeforePanel();
    const on = page.copy();
    assert.deepEqual([...new Set(on.layout.readings.map(({ state }) => state.split('|')[0]))].sort(), ['OFF', 'ON', 'SIZE_ONLY']);
    assert.deepEqual(on.events.map((line) => line.split(' ')).filter(([, kind]) => kind === 'corrections').map(([, , mode]) => mode), ['SIZE_ONLY', 'OFF', 'ON']);
    assert.equal(on.marksLeft.ON['fullscreen-fit'], 1);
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
    assert.ok(page.copy().events.some((line) => line.split(' ')[1] === 'click'));

    const { documentElement } = page.document;
    Object.defineProperty(page.document, 'documentElement', { configurable: true, get() { throw new Error('SECRET'); } });
    page.controls.readBeforePanel();
    Object.defineProperty(page.document, 'documentElement', { configurable: true, writable: true, value: documentElement });
    const copy = page.copy();
    assert.ok(copy.failedReads > 0);
    assert.doesNotMatch(JSON.stringify(copy), /SECRET|AAAAAAAAAAA|youtube\.com/);
    page.window.emit('resize');
    page.wait();
    assert.equal(page.isApplied(), true);
});

test('a touch is noted and never waits for a reading, and one coming of the controls is read once', () => {
    const page = startTrial();
    const timesOf = () => page.copy().costMs.controls?.[0] ?? 0;
    const before = timesOf();
    page.browser.emitDocument('click', page.video);
    assert.equal(timesOf(), before);
    const bar = page.player.append(element('div', ['ytp-chrome-bottom'], [340, 12, 497, 70]));
    const top = page.player.append(element('div', ['ytp-chrome-top'], [0, 12, 497, 40]));
    const move = (target) => page.browser.emitDocument('transitionend', target, { propertyName: 'opacity' });
    move(bar);
    [top, bar, top].forEach(move);
    assert.equal(timesOf(), before + 1);
    page.player.attributes.class = 'html5-video-player ytp-autohide';
    [bar, top].forEach(move);
    assert.equal(timesOf(), before + 2);
});

test('it tells which phase of the page a reading is from, and on how many videos a correction has failed', () => {
    const page = startTrial();
    page.controls.readBeforePanel();
    const { layout } = page.copy();
    const { corrections } = layout.readings.find(({ cause }) => cause === 'BEFORE_PANEL');
    assert.match(corrections.fullscreenVideo, /^APPLIED:\w+ \| ELIGIBLE:policy-agreed$/);
    assert.deepEqual(Object.keys(corrections), ['fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'fullscreenControls', 'fullscreenGrid', 'panelBelow', 'dragRest', 'touchControls', 'controlPlaces', 'panelButtons', 'seekAcross', 'liveBar', 'settingsMenu']);
    page.exit();
    page.wait();
    page.controls.readBeforePanel();
    const [last] = page.copy().layout.readings.filter(({ state }) => state.includes('AFTER_FS'));
    assert.deepEqual(Object.keys(last.corrections), ['dragRest', 'theatreChat', 'theatreVideo', 'pageOrder', 'watchColumn', 'chatFit', 'touchControls', 'controlPlaces', 'settingsMenu'], 'those that can work here');
    const phases = page.copy().layout.readings.map(({ state }) => state.split('|').slice(1, 3).join(' '));
    assert.ok(phases.includes('FS FIRST'), phases.join());
    assert.ok(phases.some((phase) => /^(PORTRAIT|LANDSCAPE) AFTER_FS$/.test(phase)), phases.join());
});

test('while the page is busy nothing is read, and afterwards once for all that has changed', () => {
    const idle = [];
    const page = startTrial((window) => { window.requestIdleCallback = (take) => idle.push(take); });
    const timesOf = () => page.copy().costMs.layout?.[0] ?? 0;
    assert.deepEqual([page.isApplied(), timesOf(), idle.length], [true, 0, 1], 'on its way it has changed several times');
    idle.shift()();
    assert.equal(timesOf(), 1);
    // The panel does not wait, and leaves nothing to do.
    page.exit();
    page.wait();
    assert.equal(idle.length, 1);
    page.controls.readBeforePanel();
    idle.shift()();
    assert.equal(timesOf(), 2);
});

test('what went wrong on the way, and how long the page takes, are told without a reading', () => {
    let notice = null;
    const page = startTrial((window) => {
        window.PerformanceObserver = class {
            static supportedEntryTypes = ['longtask'];
            constructor(callback) { notice = callback; }
            observe() {}
        };
    });
    notice({ getEntries: () => [{ duration: 180.4 }] });
    page.video.attributes.style = 'width: 732px;';
    page.window.emit('resize');
    page.wait();
    const { costMs, events, slow, causes } = JSON.parse(page.controls.exportEvidence({ build: 'P6-7E-0123456789' }, []));
    assert.deepEqual([costMs.longtask, costMs.enterToRest[0], costMs.runtimeRead[0] > 0], [[1, 180.4, 180.4], 1, true]);
    assert.ok(causes.resize === 1 && causes.fullscreenchange === 1, JSON.stringify(causes));
    const lines = events.map((line) => line.split(' ').slice(1).join(' '));
    assert.ok(lines.includes('fullscreen enter') && !lines.some((line) => /longtask/.test(line)), lines.join());
    assert.match(slow.join(), /^\d+ 180$/, 'beside the events, which they would push out');
    assert.ok(lines.some((line) => /^fullscreenVideo CONFLICT:/.test(line)), lines.join());
});

test('after a touch in fullscreen it tells where everything is, only when it has moved, and how wide the bar was made', () => {
    const page = startTrial((window) => {
        window.innerHeight = 411;
        window.outerWidth = 923;
        window.visualViewport = { offsetTop: 0, pageTop: 0, height: 411, addEventListener() {} };
        window.navigator = { userAgent: 'Mozilla/5.0 (Linux; Android 14; SECRET) Chrome/140', maxTouchPoints: 5 };
    });
    const touch = () => {
        page.browser.emitDocument('touchend', page.video);
        page.wait();
    };
    const told = () => JSON.parse(page.controls.exportEvidence({ build: 'P6-7E-0123456789' }, []));
    const shifts = () => told().events.filter((line) => / shift /.test(line));
    touch();
    touch();
    assert.equal(shifts().length, 1);
    page.window.visualViewport.offsetTop = 38;
    touch();
    assert.equal(shifts().length, 2);
    assert.match(shifts()[1], /view:38\/0\/411/);
    const { seekBar } = told();
    assert.deepEqual([seekBar.android, seekBar.chrome, seekBar.outer], [true, true, 923]);
    assert.doesNotMatch(JSON.stringify(told()), /SECRET|Mozilla/);
});

test('the settings menu is told by kinds and numbers, never by its words', () => {
    const page = createPlayer();
    assert.equal(page.reads.readSettings(), null, 'closed');
    page.menu.place([100, 300, 200, 120]);
    const item = (top, d) => new FakeElement('div', { classes: ['ytp-menuitem'], rect: [top, 300, 200, 48], children: [
        new FakeElement('div', { classes: ['ytp-menuitem-icon'], children: [new FakeElement('path', { attributes: { d } })] }), page.label('SECRETTEXT')] });
    const panel = page.menu.append(new FakeElement('div', { classes: ['ytp-panel'], rect: [100, 300, 200, 100], children: [
        item(100, 'M7 7h10v10H7z and more'), item(148, 'M1 1'), item(196, 'M2 2')] }));
    const first = page.reads.readSettings();
    assert.deepEqual([first.level, first.count, [...first.seen], first.columns, first.items.length], ['FIRST', 3, [0, 1], 1, 3]);
    assert.ok([...first.items].every((name) => /^\?M[\d .,\w-]{1,18}$/.test(name)), 'what is not known by the beginning of its picture');
    assert.doesNotMatch(JSON.stringify(first), /SECRET/);
    panel.append(new FakeElement('div', { classes: ['ytp-panel-header'] }));
    const below = page.reads.readSettings();
    assert.deepEqual([below.level, below.items], ['BELOW', 3], 'of a level below only how many');
});

test('the button of the menu is told at each moment, with what lies on it and what hides it, in a short copy', () => {
    const page = startTrial(undefined, { connect: false, controls: {} });
    const button = page.player.querySelector('.ytp-settings-button');
    assert.ok(button);
    const touch = () => { page.browser.emitDocument('touchend', page.player); page.wait(); };
    const copy = (purposes) => JSON.parse(page.controls.exportEvidence({ build: 'P6-7E-0123456789' }, purposes));
    touch();
    assert.deepEqual(copy(['menu']).menuButton, [], 'no menu, no reading');
    button.attributes['aria-expanded'] = 'true';
    touch();
    touch();
    button.attributes['aria-expanded'] = 'false';
    button.parentNode.computed = { ...button.parentNode.computed, opacity: '0' };
    touch();
    page.player.classes.push('ytp-autohide');
    touch();
    page.player.classes.pop();
    touch();
    const { menuButton, settingsMenus, layout, events } = copy(['menu']);
    const moments = menuButton.map(({ state }) => state.split('|').at(-1));
    assert.deepEqual([...moments].sort(), ['CLOSED', 'CLOSED_AND_HIDDEN', 'CLOSED_AT_REST', 'OPENED', 'OPEN_AT_REST', 'SHOWN_AGAIN']);
    const [last] = menuButton.filter(({ state }) => state.endsWith('SHOWN_AGAIN'));
    assert.ok(last.box.length === 4 && last.hits.length === 5, JSON.stringify(last));
    assert.ok(last.hiding.some((line) => line.includes('op0')), JSON.stringify(last));
    assert.deepEqual([layout, Array.isArray(settingsMenus)], [undefined, true]);
    assert.ok(events.some((line) => / menu open$/.test(line)) && events.some((line) => / menu closed$/.test(line)));
    assert.ok(JSON.stringify(copy(['menu'])).length < 9000 && JSON.stringify(copy(['place'])).length < 4000);
    assert.doesNotMatch(JSON.stringify(copy(['menu'])), /SECRET|https?:/);
});

test('a page left moved is told after fullscreen, and that the browser took the finger over', () => {
    const page = startTrial();
    page.browser.emitDocument('pointercancel', page.player, { pointerType: 'touch' });
    page.browser.emitDocument('pointercancel', page.player, { pointerType: 'mouse' });
    page.root.classes.push('gesture-dragging');
    page.exit();
    page.wait();
    const { events, menuButton } = JSON.parse(page.controls.exportEvidence({ build: 'P6-7E-0123456789' }, ['place']));
    assert.equal(events.filter((line) => /touch-taken FS$/.test(line)).length, 1);
    assert.ok(events.some((line) => / shift fs:0 .*drag:LEFT\/(?:un)?marked/.test(line)), events.join('\n'));
    assert.equal(menuButton, undefined);
    assert.ok(events.every((line) => /^\d+ (?:shift|swipe|fullscreen|touch-taken|fullscreenVideo|dragRest) /.test(line)));
});

test('a touch on the bar, the preview and a judged swipe each have a short copy, without anything of the video', () => {
    const page = startTrial();
    const bar = page.player.append(new FakeElement('div', { classes: ['ytp-progress-bar-container'], attributes: { class: 'ytp-progress-bar-container' }, rect: [380, 12, 500, 6] }));
    const touch = (type, x, target = bar) => page.browser.emitDocument(type, target, {
        touches: type === 'touchend' ? [] : [{ clientX: x, clientY: 380, identifier: 1 }], changedTouches: [{ clientX: x, clientY: 380, identifier: 1 }],
        isTrusted: true, timeStamp: 0, pointerId: 1, composedPath: () => []
    });
    touch('touchstart', 200);
    touch('touchmove', 300);
    touch('touchend', 300);
    page.wait();
    touch('touchstart', 200, page.video);
    page.exit();
    page.wait();
    const copy = (purpose) => JSON.parse(page.controls.exportEvidence({ build: 'P6-7E-R10-0123456789' }, [purpose]));
    const seek = copy('seek');
    const tell = JSON.stringify(seek);
    assert.ok(seek.events.some((line) => / touch FS on:seek-bar fingers:1$/.test(line)), tell);
    assert.ok(seek.events.some((line) => / seek bar:-?\d+ box:\S+ lifted:\S+ drag:0 strip:\S+ picture:\S+ line:\S+ up:\S+ down:\S+ live:0 fixed:0 open:0 big:0 panel:\S+ across:[01] large:none small:none gap:- left:\S+ seen:\S+ swipe:\S+$/.test(line)), tell);
    assert.ok(seek.now.swipeExit, tell);
    const gesture = copy('gesture');
    assert.ok(gesture.events.some((line) => / fullscreen exit by:page-or-browser$/.test(line)), JSON.stringify(gesture));
    assert.ok(gesture.events.every((line) => /^\d+ (?:touch|swipe|fullscreen|touch-taken|menu) /.test(line)));
    for (const text of [tell, JSON.stringify(gesture)]) assert.ok(text.length < 4500 && !/SECRET|https?:|AAAAAAAAAAA/.test(text), text);
});

test('the menus are on every copy, the newest of each kind, in a room of their own', () => {
    const { LIMITS, createControlLog, exportLog } = createLog();
    const log = createControlLog();
    assert.equal('settingsMenus' in JSON.parse(copyOf(log, exportLog)), false);
    for (let index = 0; index < 9; index += 1) log.recordMenu(`KIND_${index % 8}`, { index, items: Array(12).fill('?M12.33 1.00C12.22 ') });
    const { settingsMenus } = JSON.parse(copyOf(log, exportLog, []));
    assert.deepEqual([settingsMenus.at(-1).index, settingsMenus.at(-1).state], [8, 'KIND_0']);
    assert.ok(settingsMenus.length <= 6 && JSON.stringify(settingsMenus).length <= LIMITS.menus);
});

test('a panel under a layer that lets touches through is told as covered, and what hides or cuts it by name', () => {
    const page = createPlayer();
    const raised = (z) => element('div', [], [0, 0, 600, 411], [], { id: 'player-container', computed: { position: 'absolute', zIndex: z } });
    const ambient = element('div', [], [0, 0, 923, 411], [], { id: 'cinematics', computed: { position: 'absolute', pointerEvents: 'none' } });
    const beside = element('div', [], [0, 0, 600, 411], [element('div', [], [0, 0, 600, 411], [ambient], { id: 'cinematics-full-bleed-container' }), raised('auto')],
        { id: 'player-full-bleed-container', computed: { position: 'relative' } });
    const frame = element('iframe', [], [0, 600, 323, 371], [], { id: 'chatframe' });
    const box = element('div', [], [0, 600, 323, 371], [frame], { id: 'panels-full-bleed-container', computed: { transform: 'matrix(1, 0, 0, 1, 0, 0)' } });
    assert.equal(page.reads.readPanel(), 'panel:NO_BOX');
    page.root.append(element('div', [], [0, 0, 923, 411], [beside, box], { id: 'full-bleed-container', computed: { position: 'relative' } }));
    const order = [...page.root.querySelectorAll('*')];
    FakeElement.prototype.compareDocumentPosition = function compare(other) { return order.indexOf(this) < order.indexOf(other) ? 4 : 2; };
    const told = () => Object.fromEntries(page.reads.readPanel().split(' ').map((part) => [part.split(':')[0], part.slice(part.indexOf(':') + 1)]));

    assert.deepEqual([told().panel, told().box, told().over, told().under], ['CHAT', '600,0,323,371', '-', 'div#cinematics'], 'the page by itself');
    order.reverse();
    assert.equal(told().over, 'div#cinematics', 'on the same level the later one is in front');
    order.reverse();
    beside.computed.zIndex = '1';
    assert.deepEqual([told().over, told().under, told().opacity, told().hidden], ['div#cinematics', '-', '1', '-'], 'covered, and nothing else tells it');
    beside.computed.zIndex = 'auto';
    beside.children[1].computed.zIndex = '1';
    assert.deepEqual([told().over, told().z], ['-', 'auto/1/auto'], 'the player alone is raised');
    box.computed.opacity = '0';
    assert.deepEqual([told().opacity, told().hidden], ['0', 'opacity@div#panels-full-bleed-container']);
    delete box.computed.opacity;
    Object.assign(box, { computed: { ...box.computed, overflowX: 'hidden', position: 'relative' } });
    box.place([0, 600, 323, 200]);
    assert.match(told().cut, /^div#panels-full-bleed-container=0\/0\/171\/0$/);
    delete FakeElement.prototype.compareDocumentPosition;
});

test('whose the panel is for a finger is asked at nine places, with what has taken its moves and how far it is scrolled', () => {
    const page = createPlayer();
    const list = element('div', [], [0, 600, 323, 340], [], { id: 'content' });
    const panel = element('ytd-engagement-panel-section-list-renderer', [], [0, 600, 323, 371], [list], { attributes: { visibility: 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED', 'target-id': 'engagement-panel-structured-description' } });
    const box = element('div', [], [0, 600, 323, 371], [panel], { id: 'panels-full-bleed-container' });
    const picture = element('div', ['ytp-storyboard-framepreview-img'], [0, 96, 731, 411]);
    page.root.append(element('div', [], [0, 0, 923, 411], [picture, box], { id: 'full-bleed-container' }));
    Object.assign(list, { scrollTop: 120, scrollHeight: 2340, clientHeight: 340 });
    // The picture ends within the panel: the middle belongs to it, the right side does not.
    page.document.elementsFromPoint = (x) => (x < 827 ? [picture, box] : [list, box]);
    const told = () => page.reads.readPanel();
    assert.match(told(), / hit:ytp-storyboard-framepreview-img own:3\/9=ytp-storyboard-framepreview-img moves:auto scroll:120\/2000 /);
    page.document.elementsFromPoint = (x) => (x > 827 ? [picture, box] : [list, box]);
    assert.match(told(), / own:6\/9=ytp-storyboard-framepreview-img /, 'the middle alone would not tell it');
    page.document.elementsFromPoint = () => [list, box];
    box.computed = { ...box.computed, touchAction: 'none' };
    assert.match(told(), / own:9\/9 moves:none /);
});

test('how large the previews are drawn, and how far they are cut off, is told by the player or by the screen', () => {
    const page = createPlayer();
    const told = () => /large:\S+ small:\S+ gap:\S+/.exec(page.reads.readSeek())[0];
    const { player } = page;
    player.place([0, 0, 600, 411]);
    const large = element('div', ['ytp-storyboard-framepreview-img'], [0, 97, 728, 411]);
    const small = element('div', ['ytp-tooltip-bg'], [112, 669, 241, 136]);
    const time = element('div', ['ytp-tooltip-progress-bar-pill'], [255, 750, 79, 32]);
    const tip = element('div', ['ytp-tooltip', 'ytp-preview'], [112, 668, 243, 138], [small, time], { computed: { position: 'absolute' } });
    player.append(large);
    player.append(tip);
    const line = player.querySelector('.ytp-progress-bar') ?? player.append(element('div', ['ytp-progress-bar'], [0, 0, 0, 0]));
    line.place([384, 12, 899, 6]);
    assert.equal(told(), 'large:728x411/225 small:241x136/310 gap:97', 'both are cut off by the player');
    tip.computed.position = 'fixed';
    page.window.innerWidth = 923;
    page.window.innerHeight = 411;
    assert.match(told(), / small:241x136\/0 /, 'by the screen, where that places it');
    large.computed = { scale: '0.5' };
    large.place([0, -64, 728, 411]);
    assert.match(told(), /^large:364x206\/0 /, 'as it is drawn, and not its box');
});

test('what the page leaves behind after a seek is told: its states, whether the controls are seen and touched, and why a swipe is none', () => {
    const page = createPlayer();
    const { player } = page;
    const told = () => / left:\S+ seen:\S+ swipe:\S+$/.exec(page.reads.readSeek())[0];
    const gear = player.querySelector('.ytp-settings-button');
    assert.match(told(), / left:- seen:\S*settings=1\/shown\/\S+ swipe:\S+$/);
    player.append(element('div', ['ytp-progress-bar-container', 'ytp-drag'], [12, 380, 576, 5]));
    player.classes.push('ytp-fine-scrubbing-enable', 'ytp-progress-bar-hover');
    assert.equal(page.reads.isStripOpen(), true);
    assert.match(told(), / left:drag,hover,strip /);
    player.classes = player.classes.filter((name) => !['ytp-fine-scrubbing-enable', 'ytp-progress-bar-hover'].includes(name));
    gear.parentNode.computed = { ...gear.parentNode.computed, opacity: '0' };
    page.document.elementsFromPoint = () => [gear, player];
    assert.equal(page.reads.isStripOpen(), false);
    assert.match(told(), / left:drag seen:\S*settings=0\/shown\/own/, 'clear, and still what a finger meets');
    page.document.elementsFromPoint = () => [player];
    assert.match(told(), /settings=0\/shown\/other/);
});

test('what the bar of a live stream was judged is in the copy for the bar', () => {
    const { EVENTS_OF } = createLog();
    assert.match('12 swipe seeking', EVENTS_OF.seek);
    for (const name of ['liveBar', 'seekAcross']) for (const kind of ['seek', 'panel']) assert.match(`12 ${name} APPLIED`, EVENTS_OF[kind]);
});

test('the copy for the panel alone holds what is seen of it now, how it was judged, and nothing of the video', () => {
    const page = startTrial();
    page.wait();
    const text = page.controls.exportEvidence({ build: 'P6-7E-R10-0123456789' }, ['panel']);
    const { now, events } = JSON.parse(text);
    assert.match(now.panel, /^panel:/);
    assert.match(now.judged, /^cover:chat chat:OPEN /);
    assert.match(now.corrections.fullscreenChat, / \| /);
    assert.ok(events.some((line) => / panel panel:/.test(line)), text);
    assert.ok(text.length < 4500 && !/SECRET|https?:|AAAAAAAAAAA/.test(text), text);
});
