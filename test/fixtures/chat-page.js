// A synthetic portrait watch page with a live chat below the player, with the
// vertical positions that were measured on a real device: player at 56, chat at
// 376 with a height of 596, a bar of another extension in between. Rects are
// computed from margins and paddings, and the rules of src/chat-fit.css are
// applied, so feedback becomes visible.
const { createLedger } = require('../../src/mutation-ledger.js');
const { createMutationController } = require('../../src/mutation-controller.js');
const { createChatFit } = require('../../src/chat-fit.js');
const policy = require('../../src/chat-fit-policy.js');
const { FakeElement, watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fake-browser.js');

const hrefOf = (id, list = '') => `https://www.youtube.com/watch?v=${id}${list}`;

function createChatPage({ setup = null, connect = true, trace = false, onStage = null, onSample = null } = {}) {
    const css = {
        width: 411, height: 757, screen: [412, 915], playerHeight: 231.4,
        columnsPadding: 24, // between the player and the column
        bar: 52, barMargin: [0, 0], chatMargin: 12.6, chatHeight: 596,
        playlist: 0, // height of a playlist above the chat
        spacer: 0, // height of an empty box above the chat
        visual: 709.3, offsetTop: 0, scrollY: 0, visualWidth: null,
        ruleWorks: true, liftWorks: true, scaleWorks: true,
        // Whether the browser has scroll-linked animations. Without them the player
        // is not made smaller, and the page is not held in place.
        canHold: false,
        // How the browser answers when something above the visible part changes its
        // height: 'whole' pixels, 'none' (not at all), 'late', 'half', 'twice'.
        anchoring: 'whole', onLayout: null,
        rootStyle: {}, // the page's own style of the watch root
        iframeFollows: true, collapsed: false
    };
    const make = (tag, id, children = []) => new FakeElement(tag, { id, children });
    const source = watchRoot('AAAAAAAAAAA');
    const [player, details, chat] = [...source.children];
    [player, details, chat].forEach((child) => child.detach());
    allowWrites(player);
    const video = player.children[0];
    const iframe = chat.children[0];
    const bar = make('div', 'other-extension-bar', [make('button', '')]);
    const playlist = make('ytd-playlist-panel-renderer', 'playlist');
    const spacer = make('div', 'spacer');
    const container = make('div', 'chat-container');
    const inner = make('div', 'primary-inner', [container]);
    const columns = allowWrites(make('div', 'columns', [make('div', 'primary', [inner])]));
    const root = allowWrites(source);
    root.append(player);
    root.append(columns);
    allowWrites(chat);
    container.append(chat);
    inner.append(details);
    const browser = createBrowser({ href: hrefOf('AAAAAAAAAAA'), root });
    const { window, document } = browser;
    allowWrites(document); // the root of the page has a mark while the page is given back
    document.activeElement = document.body;
    let clock = 0;
    window.performance = { now: () => clock };
    window.CSS = { supports: () => css.canHold };
    // Reading a position makes the browser lay out the page and adjust the scroll
    // position, before the reading returns.
    let laidOut = 0;
    let lateBy = 0;
    const isAnchoring = () => root.getAttribute('data-ynv-chat-follow') === null;
    const spacerOf = () => (css.canHold && isRule(root, 'data-ynv-chat-spacer') ? value(root, '--ynv-chat-spacer') : 0);
    const layouts = [];
    function relayout() {
        const next = spacerOf();
        const change = next - laidOut;
        if (next || change) {
            layouts.push([next, isAnchoring()]);
            css.onLayout?.(next, isAnchoring(), layouts.length);
        }
        if (!change) return;
        laidOut = next;
        if (!isAnchoring()) return;
        const by = { none: 0, late: 0, half: change / 2, twice: change * 2 }[css.anchoring] ?? Math.round(change);
        if (css.anchoring === 'late') lateBy += Math.round(change);
        css.scrollY = Math.max(0, css.scrollY + by);
    }
    Object.defineProperty(window, 'scrollY', { get: () => { relayout(); return css.scrollY; }, set() {} });

    const isRule = (element, name) => css.ruleWorks && !document.fullscreenElement && element.getAttribute(name) === 'active';
    const value = (element, name) => Number.parseFloat(element.style.getPropertyValue(name));
    const marginOf = (element, own) =>
        (css.liftWorks && isRule(element, 'data-ynv-chat-lift') ? value(element, '--ynv-chat-margin') : own);
    const scaleOf = () => (css.scaleWorks && isRule(player, 'data-ynv-chat-shrink') ? value(player, '--ynv-chat-scale') : 1);
    // The scroll-linked animation: the browser moves the page along by itself.
    const shiftOf = () => (css.canHold && isRule(root, 'data-ynv-chat-hold')
        ? Math.min(Math.max(css.scrollY - value(root, '--ynv-chat-hold-from'), 0), value(root, '--ynv-chat-hold-size')) : 0);
    const isFit = () => isRule(chat, 'data-ynv-chat-fit') && !css.collapsed;
    // The order in the container: what is present, then the chat.
    function layout() {
        const top = { player: 56 };
        const playerHeight = css.playerHeight * scaleOf();
        const playerBottom = 56 + playerHeight;
        top.columns = 56 + css.playerHeight + marginOf(columns, 0);
        let y = top.columns + css.columnsPadding;
        top.container = y;
        for (const [name, height, margin] of [
            ['playlist', css.playlist, [0, 0]], ['spacer', css.spacer, [0, 0]], ['bar', css.bar, css.barMargin]
        ]) {
            if (!height) continue;
            top[name] = y + margin[0];
            y = top[name] + height + margin[1];
        }
        top.chat = y + marginOf(chat, css.chatMargin);
        const chatHeight = css.collapsed ? 48 : isFit() ? value(chat, '--ynv-chat-height') : css.chatHeight;
        const frame = css.iframeFollows ? chatHeight : css.chatHeight;
        top.details = top.chat + chatHeight + 24;
        return { top, playerHeight, playerBottom, chatHeight, frame, end: top.details + 180 };
    }
    const setRect = (element, read) => Object.defineProperties(element, {
        rect: {
            get() {
                relayout();
                const box = read(layout());
                const down = element === root ? shiftOf() : root.contains(element) ? shiftOf() + spacerOf() : 0;
                return box && [box[0] - css.scrollY + down, 0, css.width, box[1]];
            },
            set() {}
        },
        clientWidth: { get: () => css.width, set() {} }, scrollWidth: { get: () => css.width, set() {} },
        clientHeight: { get: () => read(layout())?.[1] ?? 0, set() {} }
    });
    [document, document.body, browser.manager.parentNode, browser.manager]
        .forEach((element) => setRect(element, ({ end }) => [0, end + 3000]));
    Object.defineProperty(document, 'clientHeight', { get: () => css.height, set() {} });
    setRect(root, ({ end }) => [56, end - 56]);
    [player, video].forEach((element) => setRect(element, ({ playerHeight }) => [56, playerHeight]));
    Object.defineProperty(player, 'offsetHeight', { get: () => Math.round(css.playerHeight) });
    Object.defineProperty(root, 'computed', { configurable: true, get: () => ({ translate: root.getAttribute('data-ynv-chat-hold') === null ? 'none' : `0px ${shiftOf()}px`, ...css.rootStyle }) });
    [columns, columns.children[0]].forEach((element) => setRect(element, ({ top, end }) => [top.columns, end - top.columns]));
    setRect(inner, ({ top, end }) => [top.container, end - top.container]);
    setRect(container, ({ top, chatHeight }) => [top.container, top.chat + chatHeight - top.container]);
    setRect(chat, ({ top, chatHeight }) => [top.chat, chatHeight]);
    setRect(iframe, ({ top, frame }) => (css.collapsed ? null : [top.chat, frame]));
    setRect(details, ({ top }) => [top.details, 180]);
    for (const [name, element] of Object.entries({ bar, playlist, spacer })) {
        const box = ({ top }) => (top[name] === undefined ? null : [top[name], css[name]]);
        setRect(element, box);
        element.children.forEach((child) => setRect(child, box));
    }
    columns.computed = null;
    Object.defineProperty(columns, 'computed', { get: () => ({ marginTop: `${marginOf(columns, 0)}px` }) });
    Object.defineProperty(chat, 'computed', { get: () => ({ marginTop: `${marginOf(chat, css.chatMargin)}px` }) });
    bar.computed = { backgroundColor: 'rgb(15, 15, 15)', marginTop: '0px' };

    const sync = () => {
        const present = [[playlist, css.playlist], [spacer, css.spacer], [bar, css.bar]]
            .filter(([, height]) => height).map(([element]) => element);
        container.children = [...present, chat];
        container.children.forEach((child) => { child.parentNode = container; });
        Object.assign(window, { innerWidth: css.width, innerHeight: css.height });
        Object.assign(window.screen, { width: css.screen[0], height: css.screen[1] });
        Object.assign(window.visualViewport, {
            width: css.visualWidth ?? css.width, height: css.visual, offsetTop: css.offsetTop
        });
    };
    setup?.({ css, window, document, root, player, chat, iframe, bar, columns, container, inner, details });
    sync();

    const events = [];
    const stages = [];
    const samples = [];
    const { lifecycle, adapter } = createConnectedRuntime(browser, {
        trace, readsChat: true, policies: connect ? { [policy.FEATURE]: policy.findBlock } : {}
    });
    const controller = createMutationController({ lifecycle, adapter, createLedger });
    const feature = createChatFit({
        window, lifecycle, adapter, controller, policy,
        probe: (_, { state, reason }) => events.push(`${state}:${reason}`),
        onStage: (stage, snapshot, verdict) => { stages.push([stage, verdict]); onStage?.(stage, snapshot, verdict); },
        onSample: (snapshot, isApplied, rule) => { samples.push(isApplied); onSample?.(snapshot, isApplied, rule); }
    });
    let measurements = 0;
    lifecycle.subscribe({ result() { measurements += 1; } });

    let seen = null;
    // A resize of anything observed asks for a measurement, as in a browser.
    let announced = 0; // the scroll position of the last scroll event
    function settle() {
        for (let round = 0; round < 50; round += 1) {
            sync();
            const next = JSON.stringify([layout(), css.width]); // moving is not resizing
            if (seen !== null && next !== seen) [...browser.observers.resize].forEach((observer) => observer.callback([]));
            seen = next;
            if (lateBy) {
                css.scrollY = Math.max(0, css.scrollY + lateBy);
                lateBy = 0;
            }
            if (css.scrollY !== announced) {
                announced = css.scrollY;
                window.emit('scroll');
                if (feature.isFollowing()) lifecycle.requestMeasure('document-scroll');
            }
            if (!browser.frames.size) return;
            browser.runFrame();
        }
        throw new Error('the page never becomes quiet');
    }
    function wait(limit = 12) {
        settle();
        for (let count = 0; count < limit; count += 1) {
            if (!browser.timers.size) return count;
            browser.runTimers();
            settle();
        }
        throw new Error('timers never stop');
    }
    const change = (next, type = 'resize') => {
        Object.assign(css, next);
        sync();
        if (type === 'scroll') lifecycle.requestMeasure('document-scroll');
        else if (type === 'visual') window.visualViewport.emit('resize');
        else window.emit(type);
    };
    // The keyboard opens, and the browser scrolls for the input: in steps, and
    // without any event of the user. Every step is measured.
    const typing = { height: 426, visual: 426.3 };
    // focus: what the keyboard is for, or null when that becomes known later.
    function openKeyboard(steps = [66.3, 177.5, 282.3], offsetTop = 0, focus = chat.querySelector('iframe')) {
        const start = css.scrollY;
        const seen = [];
        if (focus) focusOn(focus);
        change({ ...typing, offsetTop }, 'visual');
        settle();
        for (const step of steps) {
            clock += 16;
            scrollTo(start + step);
            seen.push(view());
        }
        return seen;
    }
    // The window of the page loses the focus when a frame inside gets it.
    function focusOn(element) {
        if (document.activeElement === element) return;
        document.activeElement = element;
        window.emit(element.tag === 'iframe' ? 'blur' : 'focus');
    }
    function closeKeyboard(visual = 757.3) {
        change({ height: 757, visual, offsetTop: 0 }, 'visual');
        wait();
    }
    // The scroll event comes first, and the extension may listen to it.
    function scrollTo(scrollY, event = null) {
        if (event) window.emit(event);
        css.scrollY = scrollY;
        sync();
        window.emit('scroll');
        if (feature.isFollowing()) lifecycle.requestMeasure('document-scroll');
        settle();
    }
    lifecycle.start();
    settle();

    // Where the page is shown, relative to the visible part.
    const view = () => {
        const { top, chatHeight, playerBottom } = layout();
        relayout();
        const start = css.scrollY + css.offsetTop - shiftOf() - spacerOf();
        return {
            playerTop: 56 - start, playerBottom: playerBottom - start, chatTop: top.chat - start,
            chatBottom: top.chat + chatHeight - start, height: css.visual, chatHeight,
            below: css.visual - (top.chat + chatHeight - start),
            // Only of interest where the browser can hold the page.
            ...(css.canHold && { scale: scaleOf(), shift: shiftOf(), barTop: top.bar === undefined ? null : top.bar - start })
        };
    };
    return {
        css, browser, window, document, root, player, chat, iframe, bar, columns, container, inner, details,
        lifecycle, adapter, controller, feature, events, stages, samples, layout, view, settle, wait, change, hrefOf,
        openKeyboard, closeKeyboard, focusOn, scrollTo, pass: (time) => { clock += time; },
        measurements: () => measurements, layouts,
        gaps: () => {
            const { top, playerBottom } = layout();
            const first = top.playlist ?? top.spacer ?? top.bar ?? top.chat;
            const lastBottom = top.bar !== undefined ? top.bar + css.bar
                : top.spacer !== undefined ? top.spacer + css.spacer
                    : top.playlist !== undefined ? top.playlist + css.playlist : null;
            return [first - playerBottom, lastBottom === null ? null : top.chat - lastBottom];
        },
        isApplied: () => chat.getAttribute('data-ynv-chat-fit') === 'active',
        PORTRAIT: { width: 411, height: 757, screen: [412, 915], visual: 709.3 },
        LANDSCAPE: { width: 923, height: 411, screen: [915, 412], visual: 411 }
    };
}

module.exports = { createChatPage };
