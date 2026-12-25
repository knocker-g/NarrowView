// A synthetic portrait watch page with the layout that was measured on a real
// device: a centred column whose minimum width is larger than its container
// offers. Rects are computed from that, never set, and the rule of
// src/watch-column.css is applied, so feedback becomes visible.
const { createLedger } = require('../../src/mutation-ledger.js');
const { createMutationController } = require('../../src/mutation-controller.js');
const { createSettledCorrection } = require('../../src/settled-correction.js');
const { createFullscreenVideo } = require('../../src/fullscreen-video.js');
const videoPolicy = require('../../src/fullscreen-video-policy.js');
const policy = require('../../src/watch-column-policy.js');
const { FakeElement, watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fake-browser.js');

const hrefOf = (id, list = '') => `https://www.youtube.com/watch?v=${id}${list}`;

function createColumnPage({
    connect = true, readsColumn = true, chat = true, playlist = false, trace = false, setup = null, onStage = null, onStartCheck = null, onRecheck = null
} = {}) {
    const root = watchRoot('AAAAAAAAAAA', { chat, playlist });
    const content = [...root.children];
    content.forEach((child) => child.detach());
    const columns = root.append(new FakeElement('div', { id: 'columns' }));
    const primary = allowWrites(columns.append(new FakeElement('div', { id: 'primary' })));
    content.forEach((child) => primary.append(child));
    const browser = createBrowser({ href: hrefOf('AAAAAAAAAAA', playlist ? '&list=PLx' : ''), root });
    const { window, document } = browser;
    const find = (selector) => root.querySelector(selector);
    const [player, video, details, chatFrame] =
        ['#movie_player', 'video', 'ytd-watch-metadata', 'ytd-live-chat-frame'].map(find);
    const masthead = new FakeElement('div', { id: 'masthead-container' });
    browser.manager.parentNode.append(masthead).computed = { position: 'fixed' };

    // What the layout is made of.
    const css = {
        width: 411.4, height: 757, screen: [412, 915], minWidth: 240 * 16 / 9, margin: [16, 0], padding: [0, 16],
        boxSizing: 'content-box', isCentred: true, isGrowing: true, playerMin: 0, wideChild: 0, detachedWide: 0,
        ruleWorks: true, scrollX: 0, sidebar: null,
        // Content of the details: what it needs in a column of the given width.
        need: () => 0,
        // Reaches over the right edge of the column's content by a fixed amount,
        // or by one that depends on the width of the column.
        overhang: 0, isPlayerOutside: false,
        columnOverflow: 'visible', watchOverflow: 'visible', direction: 'ltr',
        // The page's own resize observer: may change `need` for the new width.
        adapt: null
    };
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const readRule = () => (css.ruleWorks && !document.fullscreenElement &&
        primary.getAttribute('data-ynv-column-fit') === 'active'
        ? (name) => Number.parseFloat(primary.style.getPropertyValue(`--ynv-column-${name}`)) : null);
    function layout() {
        const rule = readRule();
        const read = (names, own) => names.map((name, index) => {
            const value = rule?.(name);
            return Number.isFinite(value) ? value : own[index];
        });
        const margin = read(['margin-left', 'margin-right'], css.margin);
        const padding = read(['padding-left', 'padding-right'], css.padding);
        const [min] = read(['min'], [css.minWidth]);
        const frame = css.boxSizing === 'border-box' ? 0 : sum(padding);
        const available = css.width - sum(margin) - frame - (css.sidebar ?? 0);
        const outer = Math.max(min, css.isGrowing ? available : 0) + frame;
        const free = css.width - outer - sum(margin) - (css.sidebar ?? 0);
        const left = (css.isCentred ? free / 2 : 0) + margin[0];
        const innerWidth = outer - sum(padding);
        const inner = left + padding[0];
        const player = Math.max(innerWidth, css.playerMin);
        const need = Math.max(css.need(innerWidth), css.wideChild);
        const overhang = typeof css.overhang === 'function' ? css.overhang(innerWidth) : css.overhang;
        const contentRight = Math.max(left + outer, inner + (css.isPlayerOutside ? 0 : player), inner + need,
            inner + innerWidth + overhang);
        // Seen from outside: what the column cuts off does not widen anything.
        const right = css.columnOverflow === 'visible' ? contentRight : left + outer;
        const watchWidth = Math.max(Math.round(css.width), Math.round(right));
        const reach = css.watchOverflow === 'visible' ? watchWidth : Math.round(css.width);
        const scrollWidth = Math.max(reach, Math.round(css.detachedWide));
        const columnWidth = Math.round(contentRight - left);
        return { min, margin, padding, left, outer, inner, innerWidth, player, need, columnWidth, watchWidth, scrollWidth };
    }
    const setRect = (element, read, scrollWidth = null) => Object.defineProperties(element, {
        rect: { get: read, set() {} },
        clientWidth: { get: () => Math.round(read()?.[2] ?? 0), set() {} },
        scrollWidth: { get: () => scrollWidth?.() ?? Math.round(read()?.[2] ?? 0), set() {} }
    });
    const at = (top, read, height) => () => {
        const [left, width] = read(layout());
        return [top, left - css.scrollX, width, height];
    };
    const inside = ({ inner, innerWidth }) => [inner, innerWidth];
    setRect(document, () => [0, -css.scrollX, Math.floor(css.width), 5000], () => layout().scrollWidth);
    [document.body, browser.manager.parentNode, browser.manager]
        .forEach((element) => setRect(element, at(0, () => [0, css.width], 5000)));
    [root, columns].forEach((element) => setRect(element, at(56, () => [0, css.width], 2000), () => layout().watchWidth));
    setRect(primary, at(56, ({ left, outer }) => [left, outer], 1900), () => layout().columnWidth);
    const ofPlayer = ({ inner, player: width }) => (css.isPlayerOutside ? [0, css.width] : [inner, width]);
    [player, video].forEach((element) => setRect(element, at(56, ofPlayer, 240)));
    setRect(details, at(300, inside, 180),
        () => Math.round(Math.max(layout().innerWidth, layout().need)));
    // The header follows the page once that is widened.
    setRect(masthead, () => [0, 0, layout().scrollWidth, 56]);
    if (chatFrame) [chatFrame, find('iframe')].forEach((element) => setRect(element, at(500, inside, 400)));
    if (playlist) setRect(find('ytd-playlist-panel-renderer'), at(900, inside, 200));
    const zero = { borderLeftWidth: '0px', borderRightWidth: '0px', paddingLeft: '0px', paddingRight: '0px' };
    columns.computed = zero;
    Object.defineProperty(root, 'computed', { configurable: true, get: () => ({ overflowX: css.watchOverflow }) });
    Object.defineProperty(primary, 'computed', { configurable: true, get: () => ({
        ...zero, overflowX: css.columnOverflow, direction: css.direction,
        minWidth: css.minWidth === null ? 'auto' : `${layout().min}px`, boxSizing: css.boxSizing,
        marginLeft: `${layout().margin[0]}px`, marginRight: `${layout().margin[1]}px`,
        paddingLeft: `${layout().padding[0]}px`, paddingRight: `${layout().padding[1]}px`
    }) });

    const syncWindow = () => {
        Object.assign(window, { innerWidth: layout().scrollWidth, innerHeight: css.height, scrollX: css.scrollX });
        Object.assign(window.screen, { width: css.screen[0], height: css.screen[1] });
        document.clientHeight = css.height;
    };
    const change = (next) => {
        Object.assign(css, next);
        syncWindow();
        window.emit('resize');
    };
    setup?.({ css, window, document, root, columns, primary, player, video, details, find, layout });
    syncWindow();

    const events = [];
    const videoEvents = [];
    const stages = [];
    const startChecks = [];
    const failedSettings = [];
    const rechecks = [];
    const { lifecycle, adapter } = createConnectedRuntime(browser, {
        trace, readsColumn, policies: connect
            ? { [policy.FEATURE]: policy.findBlock, [videoPolicy.FEATURE]: videoPolicy.findBlock } : {}
    });
    const controller = createMutationController({ lifecycle, adapter, createLedger });
    const shared = { window, lifecycle, adapter, controller };
    const videoFit = createFullscreenVideo({
        ...shared, policy: videoPolicy, probe: (_, { state, reason }) => videoEvents.push(`${state}:${reason}`)
    });
    const feature = createSettledCorrection({
        ...shared,
        feature: policy.FEATURE,
        policy,
        findOutOfScope: ({ fullscreen }) => (fullscreen === 'NONE' ? null : `fullscreen-${fullscreen}`),
        probe: ({ state, reason }) => events.push(`${state}:${reason}`),
        onStartCheck: (snapshot, reason) => { startChecks.push(reason); onStartCheck?.(snapshot, reason); },
        onRecheck: (step, detail, snapshot) => {
            rechecks.push([step, ...Object.values(detail)].join(':'));
            onRecheck?.(step, detail, snapshot);
        },
        onStage: (stage, snapshot, verdict, setting) => {
            stages.push([stage, snapshot.overflow.document.overflowX, verdict]);
            if (stage === 'after' && verdict) failedSettings.push(setting);
            onStage?.(stage, snapshot, verdict, setting);
        }
    });
    let measurements = 0;
    lifecycle.subscribe({ result() { measurements += 1; } });

    // What the user got to see: one entry per frame, taken when it is painted.
    const paints = [];
    let seen = null;
    const notified = new WeakMap(); // observer -> targets it has reported once
    // Resize observers run after layout and before painting: the page's own
    // first, then those of the extension, oldest first. A new observation always
    // reports once.
    function deliverResizes() {
        for (let round = 0; round < 10; round += 1) {
            const next = JSON.stringify([layout(), css.width]);
            const isChanged = next !== seen;
            seen = next;
            syncWindow();
            if (isChanged) css.adapt?.(layout(), css);
            const due = [...browser.observers.resize].filter((observer) => {
                const known = notified.get(observer) ?? new Set();
                notified.set(observer, known);
                const isNew = [...observer.targets.keys()].some((target) => !known.has(target));
                [...observer.targets.keys()].forEach((target) => known.add(target));
                return isChanged || isNew;
            });
            if (!due.length) return;
            due.forEach((observer) => observer.callback([]));
        }
        throw new Error('resize observers never become quiet');
    }
    function frame() {
        browser.runFrame();
        deliverResizes();
        const { unreachable } = adapter.read().column?.controls ?? { unreachable: [] };
        paints.push({
            isApplied: primary.getAttribute('data-ynv-column-fit') === 'active',
            excess: layout().scrollWidth - Math.floor(css.width), lost: unreachable.length
        });
    }
    function settle() {
        deliverResizes();
        for (let round = 0; round < 50; round += 1) {
            if (!browser.frames.size) return;
            frame();
        }
        throw new Error('the page never becomes quiet');
    }
    function wait(limit = 10, maxTimers = 1) {
        settle();
        for (let count = 0; count < limit; count += 1) {
            if (!browser.timers.size) return count;
            if (browser.timers.size > maxTimers) throw new Error('more than one timer');
            browser.runTimers();
            settle();
        }
        throw new Error('timers never stop');
    }
    const edges = (element) => {
        const { left, width } = element.getBoundingClientRect();
        return [left + css.scrollX, left + css.scrollX + width].map((value) => Math.round(value * 10) / 10);
    };
    const PORTRAIT = { width: 411.4, height: 757, screen: [412, 915] };
    const LANDSCAPE = { width: 857, height: 412, screen: [915, 412] };
    lifecycle.start();
    settle();
    return {
        css, browser, window, document, root, columns, primary, player, video, details, chat: chatFrame, masthead,
        lifecycle, adapter, controller, feature, videoFit, events, videoEvents, stages, startChecks, rechecks, layout, change, settle, frame, paints, wait, edges,
        PORTRAIT, LANDSCAPE, hrefOf,
        measurements: () => measurements,
        settings: () => [...failedSettings],
        isApplied: () => primary.getAttribute('data-ynv-column-fit') === 'active',
        excess: () => layout().scrollWidth - Math.floor(css.width)
    };
}

// The line of the details that tells views, date and tags, with a link at its end, as
// it was measured on a device: 335.6px from the left edge of the column, 92.4px wide,
// in a box that cuts off 12px before the column ends. The marker of the correction
// lets it break. link and lines can be changed later.
function addInfoRow({ css, details, layout }, { hasBox = true, height = null } = {}) {
    const state = { left: 335.6, width: 92.4, height };
    const inset = 12;
    const row = allowWrites(details.append(new FakeElement('ytd-watch-info-text')));
    const box = row.append(new FakeElement('div', { id: hasBox ? 'info-container' : 'other' }));
    box.computed = { overflowX: 'hidden', overflowY: 'hidden' };
    // Only as wide as what is in it, and cut off as well.
    const text = box.append(new FakeElement('yt-formatted-string', { id: 'info' }));
    text.computed = box.computed;
    const link = text.append(new FakeElement('a'));
    const room = () => layout().innerWidth - 2 * inset;
    const isBroken = () => row.getAttribute('data-ynv-info-lines') === 'active' &&
        state.left - inset + state.width > room();
    const rowHeight = () => state.height ?? (isBroken() ? 40 : 20);
    const left = () => layout().inner - css.scrollX;
    const live = (element, read) => Object.defineProperties(element, {
        rect: { get: read, set() {} }, clientWidth: { get: () => read()[2], set() {} }, scrollWidth: { get: () => read()[2], set() {} }
    });
    [row, box].forEach((element) => live(element, () => [320, left() + inset, room(), rowHeight()]));
    live(text, () => [320, left() + inset, Math.min(room(), state.left - inset + state.width), rowHeight()]);
    live(link, () => (isBroken() ? [340, left() + inset, state.width, 20] : [320, left() + state.left, state.width, 20]));
    return { state, row, link, isMarked: () => row.getAttribute('data-ynv-info-lines') === 'active' };
}

module.exports = { createColumnPage, addInfoRow };
