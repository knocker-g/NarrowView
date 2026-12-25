const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FakeElement, watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fixtures/fake-browser.js');
const { createAdapter } = require('../src/youtube-adapter.js');
const { createDiagnosticReads } = require('../src/adapter-diagnostics.js');
const { createLedger } = require('../src/mutation-ledger.js');
const { createMutationController } = require('../src/mutation-controller.js');
const { createSettledCorrection } = require('../src/settled-correction.js');
const { POLICIES, planSpread } = require('../src/watch-details-policy.js');
const { createChatOpenLog } = require('../src/diagnostic-recorders.js');
const { createDiagnostics } = require('../src/diagnostics.js');
const { LIMIT, exportCompact } = require('../src/compact-export.js');
const entryWait = require('../src/entry-wait.js');
const landscapeCards = require('../src/landscape-cards-policy.js');
const colors = require('../src/surface-color.js');

const FIRST = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const ZERO = { borderLeftWidth: '0px', borderRightWidth: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '0px', marginRight: '0px', minWidth: '0px' };

// Synthetic: the effect of src/watch-details.css is computed here, as far as the
// decisions depend on it. Real layout is checked in Chrome.
function createPage(options = {}) {
    const css = {
        titleLines: 4, titleWorks: true, titleAround: false, closed: false, chat: true, chatFrame: {}, detailsFrame: {}, description: 'rgba(0, 0, 0, 0.05)',
        toggle: [80, 20], toggleLeft: 20, isOnText: false, moreWorks: true, button: [366, 130, 150, 36], hitWorks: true,
        others: 0, channel: 0, nameWidth: 150, gap: 24, overflow: 0, detailsAbove: false, ...options
    };
    const make = (tag, id, rect, children = []) => new FakeElement(tag, { id, rect, children });
    const lines = () => (css.titleWorks && isOn(title, 'title') ? css.titleLines : Math.min(2, css.titleLines));
    const isOn = (element, name) => element.getAttribute(`data-ynv-${name}`) === 'active';
    const cardOf = (element) => isOn(element, 'landscape-card') &&
        {
            backgroundColor: element.style.getPropertyValue('--ynv-card-surface'), boxShadow: `inset 0 0 0 1px ${element.style.getPropertyValue('--ynv-card-line')}`,
            ...(isOn(element, 'landscape-round') && { borderTopLeftRadius: '12px' })
        };
    const title = allowWrites(make('h1', '', [0, 0, 0, 0]));
    const top = () => (css.detailsAbove || (css.pushedByTitle && isOn(title, 'title')) ? 310 : 420);
    const define = (element, name, get) => Object.defineProperty(element, name, { get, set() {}, configurable: true });
    define(title, 'rect', () => [top(), 8, 395, lines() * 28]);
    define(title, 'clientWidth', () => 395);
    define(title, 'scrollWidth', () => 395);
    define(title, 'clientHeight', () => lines() * 28);
    define(title, 'scrollHeight', () => css.titleLines * 28);
    define(title, 'computed', () => ({ lineHeight: '28px', overflowX: isOn(title, 'title') ? 'visible' : 'hidden', overflowY: isOn(title, 'title') ? 'visible' : 'hidden' }));
    const titleBox = make('div', 'title', [420, 8, 395, 56], [title]);
    define(titleBox, 'computed', () => (css.titleAround ? { overflowX: 'hidden', overflowY: 'hidden' } : {}));
    const text = make('div', 'snippet', [600, 20, 371, 60]);
    text.childNodes = [{ nodeType: 3, data: css.text ?? 'text' }];
    const expand = allowWrites(make('tp-yt-paper-button', 'expand', [0, 0, 0, 0]));
    expand.computed = { backgroundColor: css.toggleColor ?? 'rgba(0, 0, 0, 0)' };
    let isExpanded = false;
    const toggleRect = () => (isOn(expand, 'more') && css.moreWorks ? [664, 20, ...css.toggle] : [css.isOnText ? 640 : 664, css.toggleLeft, ...css.toggle]);
    define(expand, 'rect', () => (isExpanded ? null : toggleRect()));
    const collapse = allowWrites(make('tp-yt-paper-button', 'collapse', null));
    const description = allowWrites(make('div', 'description', [560, 8, 395, 130], [make('div', '', [560, 8, 395, 130], [text, expand, collapse])]));
    define(description, 'computed', () => ({
        backgroundColor: isOn(description, 'flat') ? 'rgba(0, 0, 0, 0)' : css.description, borderTopLeftRadius: css.descriptionRadius ?? '0px', ...css.descriptionFace,
        ...(css.cardWorks !== false && cardOf(description))
    }));
    const details = allowWrites(make('ytd-watch-metadata', '', [0, 0, 0, 0], [titleBox, description]));
    define(details, 'rect', () => [top(), 8, 395, 270]);
    define(details, 'computed', () => ({ boxShadow: isOn(details, 'details-card') ? 'rgb(0, 0, 0) 0px 0px 0px 6px' : 'none', ...css.detailsFrame }));
    const button = allowWrites(make('button', '', css.button));
    define(button, 'rect', () => css.button);
    define(button, 'computed', () => ({ position: isOn(button, 'chat-hit-base') ? 'relative' : 'static' }));
    const toggleBox = make('div', 'show-hide-button', [360, 8, 395, 48], [button]);
    const iframe = make('iframe', 'chatframe', [340, 8, 395, 400]);
    const chat = allowWrites(make('ytd-live-chat-frame', 'chat', [0, 0, 0, 0]));
    const setChat = () => {
        const other = (length, left) => Array.from({ length }, () => make('button', '', [366, left, 40, 36]));
        chat.children = css.closed ? [toggleBox, ...other(css.others, 300), ...(css.isLoaded ? [iframe] : [])] : [iframe];
        chat.children.forEach((child) => { child.parentNode = chat; });
        if (css.closed) chat.attributes.collapsed = '';
        else delete chat.attributes.collapsed;
        toggleBox.children = [button, ...other(css.twins ?? 0, 260)];
        toggleBox.children.forEach((child) => { child.parentNode = toggleBox; });
    };
    // Below the details, where every line of the title moves it.
    const below = () => (css.follows ? [580 + title.rect[3] - 56, 8, 395, css.closed ? 48 : 300] : null);
    define(iframe, 'rect', () => below() ?? [340, 8, 395, 400]);
    define(chat, 'rect', () => below() ?? (css.closed ? [360, 8, 395, 48] : [340, 8, 395, top() - 340 - css.gap > 0 ? top() - 340 - css.gap : 50]));
    define(chat, 'computed', () => ({ borderTopLeftRadius: isOn(chat, 'chat-card') ? '12px' : '0px', ...css.chatFrame }));
    // The row of the channel. The buttons take 262px of it, unless they are below.
    const isWrapped = () => isOn(owner, 'channel-row') && css.rowWorks !== false;
    const nameRoom = () => (isWrapped() ? 343 : css.channel - 52 - 262);
    const name = make('span', '', [480, 60, 40, 22]);
    define(name, 'clientWidth', nameRoom);
    define(name, 'scrollWidth', () => (isWrapped() ? Math.min(css.nameWidth, 343) : css.nameWidth));
    define(name, 'clientHeight', () => 22);
    define(name, 'scrollHeight', () => 22);
    define(name, 'computed', () => ({ overflowX: 'hidden', overflowY: 'visible' }));
    if (css.pull) name.append(new FakeElement('a', { rect: [480, 60, 40, 22] })).computed = { marginRight: '-1.6px' };
    const info = make('div', 'upload-info', [480, 60, 40, 40], [name]);
    define(info, 'rect', () => [480, 60, Math.max(0, nameRoom()), 40]);
    const join = make('button', '', [482, css.joinLeft ?? 142, 130, 36]);
    define(join, 'rect', () => [482, isWrapped() && css.losesJoin ? 500 : 142, 130, 36]);
    const ownerBox = make(css.ownerBox ?? 'ytd-video-owner-renderer', '', [480, 8, 395, 40], [make('a', '', [480, 8, 40, 40]), info, join]);
    const owner = allowWrites(make('div', 'owner', [480, 8, css.channel ?? 0, 40], [ownerBox]));
    owner.computed = { display: css.ownerDisplay ?? 'flex' };
    if (css.channel) details.append(owner);
    const root = allowWrites(watchRoot('AAAAAAAAAAA', { chat: false, omit: ['ytd-watch-metadata'] }));
    const comments = make('div', 'comments', [714, 8, 395, 500]);
    const primary = allowWrites(make('div', 'primary', [287, 8, 395, 1500], [...(css.chat ? [chat] : []), make('div', 'below', [420, 8, 395, 900], [details, comments])]));
    const columns = root.append(make('div', 'columns', [287, 0, 411, 1500], [primary]));
    columns.computed = ZERO;
    primary.computed = ZERO;
    const browser = createBrowser({ href: FIRST, root, width: 411 });
    const { window, document } = browser;
    document.scrollWidth = 411;
    document.documentElement.computed = { backgroundColor: 'rgb(255, 255, 255)' };
    define(document, 'scrollWidth', () => 411 + css.overflow + (css.rowWidens && isWrapped() ? 24 : 0) + (css.hitWidens && isOn(button, 'chat-hit') ? 24 : 0));
    document.createRange = () => ({ node: null, selectNodeContents() {}, getClientRects: () => [{ left: 20, top: 640, width: 371, height: 20 }] });
    document.elementsFromPoint = (x, y) => {
        const inside = ([t, l, w, h]) => x >= l && x <= l + w && y >= t && y <= t + h;
        if (css.cover) return [css.cover];
        if (css.closed && inside(chat.rect)) return [inside(css.button) || (css.hitWorks && isOn(button, 'chat-hit')) ? button : toggleBox];
        return [root];
    };
    setChat();
    const events = {};
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    const { lifecycle, adapter } = createConnectedRuntime(browser, {
        trace: true, readsColumn: true, readsChat: true, readsDetails: true, probe: diagnostics.probe,
        policies: Object.fromEntries([...POLICIES, landscapeCards, entryWait].map((policy) => [policy.FEATURE, policy.findBlock]))
    });
    diagnostics.attach(lifecycle);
    const controller = createMutationController({ lifecycle, adapter, createLedger });
    for (const policy of [...POLICIES, landscapeCards]) {
        events[policy.FEATURE] = [];
        createSettledCorrection({
            window, lifecycle, adapter, controller, feature: policy.FEATURE, policy,
            findOutOfScope: ({ fullscreen }) => (fullscreen === 'NONE' ? null : 'fullscreen'),
            probe: ({ state, reason }) => {
                events[policy.FEATURE].push(`${state}:${reason}`);
                diagnostics.probe('watch-details', { feature: policy.FEATURE, state, reason });
            }
        });
    }
    function wait() {
        for (let count = 0; count < 30; count += 1) {
            while (browser.frames.size) browser.runFrame();
            if (!browser.timers.size) return;
            browser.runTimers();
        }
        throw new Error('never quiet');
    }
    lifecycle.start();
    wait();
    const written = () => [title, details, description, expand, collapse, chat, button].flatMap(({ tag, id, attributes }) =>
        Object.keys(attributes).filter((name) => name.startsWith('data-ynv')).map((name) => `${name.slice(9)}@${id || tag}`)).sort();
    return {
        css, browser, window, document, lifecycle, adapter, controller, diagnostics, events, wait, written, title, details, description,
        expand, collapse, chat, button, iframe, root, primary, owner, cardOf,
        setCss(next) { Object.assign(css, next); setChat(); window.emit('resize'); },
        change(next) { this.setCss(next); wait(); },
        toggle(value) { isExpanded = value; collapse.rect = value ? [664, 20, 80, 20] : null; window.emit('resize'); wait(); },
        last: (feature) => events[feature].at(-1)
    };
}

test('an open chat with a cut title gets the title and both cards, and nothing else', () => {
    const page = createPage();
    assert.deepEqual(page.written(), ['chat-card@chat', 'chat-ring@chat', 'details-card@ytd-watch-metadata', 'flat@description', 'title@h1']);
    assert.equal(page.last('descriptionToggle'), 'BLOCKED:fits');
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
    assert.equal(page.details.style.getPropertyValue('--ynv-card-spread'), '6px');
    const { writes } = page.details;
    for (let i = 0; i < 5; i += 1) { page.window.emit('resize'); page.wait(); }
    assert.equal(page.details.writes, writes, 'quiet');
});

test('a title that fits, or that would push the chat down, is left alone', () => {
    assert.equal(createPage({ titleLines: 2 }).last('titleText'), 'BLOCKED:not-cut');
    assert.equal(createPage({ detailsAbove: true }).last('titleText'), 'BLOCKED:above-chat');
    assert.equal(createPage({ detailsAbove: true, chat: false }).last('titleText'), 'APPLIED:confirmed');
});

const chatBottom = ({ chat }) => chat.rect[0] + chat.rect[3];
const count = (page, start) => page.events.titleText.filter((event) => event.startsWith(start)).length;

test('a chat that comes later below the details takes only the title correction away', () => {
    const page = createPage({ chat: false, detailsAbove: true, follows: true });
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
    page.primary.append(page.chat);
    page.window.emit('resize');
    page.browser.runFrame(); // in the very measurement that finds it
    assert.ok(!page.written().includes('title@h1'));
    page.wait();
    const first = createPage({ detailsAbove: true, follows: true });
    assert.deepEqual([chatBottom(page), chatBottom(first)], [880, 880]);
    assert.equal(page.last('titleText'), 'RELEASED:above-chat');
    assert.deepEqual(page.written(), first.written());
    assert.ok(page.written().includes('details-card@ytd-watch-metadata') && page.written().includes('chat-card@chat'));
});

test('the title follows the order of details and chat, however often it changes', () => {
    const page = createPage();
    const original = page.written();
    for (let round = 1; round <= 12; round += 1) {
        page.change({ detailsAbove: true, follows: true });
        assert.equal(page.last('titleText'), 'RELEASED:above-chat');
        assert.equal(chatBottom(page), 880);
        page.change({ detailsAbove: false, follows: false });
        assert.equal(page.last('titleText'), 'APPLIED:confirmed', `round ${round}`);
        assert.deepEqual(page.written(), original);
    }
    for (const other of ['detailsCard', 'chatCard']) {
        assert.ok(!page.events[other].some((event) => event.startsWith('RELEASED')), other);
    }
});

test('a change before the correction was confirmed does not use up the attempts', () => {
    const page = createPage({ detailsAbove: true, follows: true });
    for (let round = 0; round < 5; round += 1) {
        page.setCss({ detailsAbove: false, follows: false });
        page.browser.runFrame();
        page.browser.runTimers();
        page.browser.runFrame();
        assert.equal(page.last('titleText'), 'APPLIED:unconfirmed', `round ${round}`);
        page.change({ detailsAbove: true, follows: true });
        assert.ok(!page.written().includes('title@h1'));
    }
    page.change({ detailsAbove: false, follows: false });
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
});

test('a chat below the details is not pushed when it is opened or closed', () => {
    const page = createPage({ detailsAbove: true, follows: true, closed: true });
    for (const closed of [false, true, false]) {
        page.change({ closed });
        assert.ok(!page.written().includes('title@h1'));
        assert.equal(chatBottom(page), closed ? 628 : 880);
    }
    page.change({ detailsAbove: false, follows: false });
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
    page.change({ closed: true });
    page.change({ closed: false });
    assert.equal(count(page, 'RELEASED'), 0, 'above the details it does not matter');
});

test('a page that moves the chat below because of the longer title does not swing', () => {
    const page = createPage();
    page.css.pushedByTitle = true;
    page.change({ detailsAbove: true, follows: true });
    page.change({ detailsAbove: false, follows: false });
    for (let i = 0; i < 8; i += 1) { page.window.emit('resize'); page.wait(); }
    assert.equal(page.last('titleText'), 'STOPPED:did-not-last');
    assert.ok(count(page, 'APPLIED:unconfirmed') <= 3);
    assert.ok(!page.written().includes('title@h1'));
});

test('a chat that is not rendered below the details does not matter', () => {
    const page = createPage({ detailsAbove: true, follows: true });
    assert.equal(page.last('titleText'), 'BLOCKED:above-chat');
    for (const element of [page.chat, page.iframe]) Object.defineProperty(element, 'rect', { value: null });
    page.window.emit('resize');
    page.wait();
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
});

test('short interruptions for another reason do not use up the attempts', () => {
    const page = createPage({ detailsAbove: true, follows: true });
    page.setCss({ detailsAbove: false, follows: false });
    for (let round = 0; round < 3; round += 1) {
        page.browser.runFrame();
        page.browser.runTimers();
        page.browser.runFrame();
        assert.equal(page.last('titleText'), 'APPLIED:unconfirmed', `round ${round}`);
        const twin = new FakeElement('h1', { rect: [500, 8, 395, 56] });
        page.details.append(twin);
        page.window.emit('resize');
        page.browser.runFrame();
        assert.equal(page.last('titleText'), 'RELEASED:capability:title:AMBIGUOUS');
        page.details.children = page.details.children.filter((child) => child !== twin);
        page.window.emit('resize');
    }
    page.wait();
    assert.equal(page.last('titleText'), 'APPLIED:confirmed');
});

test('a title that stays cut is withdrawn and not tried again', () => {
    for (const [options, reason] of [[{ titleWorks: false }, 'spilling'], [{ titleAround: true }, 'cut-around']]) {
        const page = createPage(options);
        assert.ok(page.events.titleText.includes(`RELEASED:${reason}`), page.events.titleText.join());
        assert.ok(!page.written().includes('title@h1'));
        const count = page.events.titleText.filter((event) => event.startsWith('APPLIED')).length;
        page.window.emit('resize');
        page.wait();
        assert.equal(page.events.titleText.filter((event) => event.startsWith('APPLIED')).length, count);
        assert.ok(page.written().includes('details-card@ytd-watch-metadata'), 'the others are independent');
    }
});

test('a card that the page has already is not framed twice', () => {
    const page = createPage({ chatFrame: { borderTopWidth: '1px', borderTopLeftRadius: '12px' }, detailsFrame: { backgroundColor: 'rgb(240, 240, 240)' } });
    assert.deepEqual([page.last('chatCard'), page.last('detailsCard')], ['BLOCKED:already-card', 'BLOCKED:already-card']);
    const bordered = createPage({ chatFrame: { borderTopWidth: '1px' } });
    assert.ok(bordered.written().includes('chat-card@chat') && !bordered.written().includes('chat-ring@chat'));
    assert.ok(!createPage({ description: 'rgba(0, 0, 0, 0)' }).written().includes('flat@description'));
});

test('the card of the details stays within the page and off its neighbours', () => {
    const room = { left: 8, right: 8, top: 24, bottom: 24 };
    const edges = ({ room: r, excess = 0 }) => {
        const card = planSpread({ room: r, excess });
        return card && [card.spread - card.x, card.spread + card.x, card.spread - card.y, card.spread + card.y];
    };
    assert.deepEqual(edges({ room }), [6, 6, 6, 6]);
    assert.deepEqual(edges({ room: { ...room, left: 16, right: 16 } }), [8, 8, 8, 8]);
    assert.deepEqual(edges({ room: { ...room, bottom: 0 } }), [6, 6, 12, 0]);
    assert.deepEqual(edges({ room: { ...room, top: 0 } }), [6, 6, 0, 12]);
    // Content that sticks out gets the room it needs, up to the edge of the page.
    assert.deepEqual(edges({ room: { ...room, right: 30 }, excess: 18.4 }), [6, 21, 13.5, 13.5]);
    assert.deepEqual(edges({ room: { ...room, right: 15 }, excess: 18.4 }), [6, 13, 9.5, 9.5]);
    assert.equal(edges({ room: { ...room, left: 5 } }), null);
    assert.equal(edges({ room: { ...room, top: 4, bottom: 4 } }), null);
    for (const [left, right, top, bottom, excess] of [[9, 40, 11, 7, 20], [30, 6, 3, 30, 0], [16, 16, 9, 9, 12]]) {
        const [l, r, t, b] = edges({ room: { left, right, top, bottom }, excess });
        assert.ok(l <= left && r <= right && t <= top && b <= bottom && Math.min(l, r, t, b) >= 0, [l, r, t, b].join());
    }
});

test('the control below the description is moved only when it is cut or lies on text', () => {
    assert.equal(createPage().last('descriptionToggle'), 'BLOCKED:fits');
    const page = createPage({ isOnText: true });
    assert.equal(page.last('descriptionToggle'), 'APPLIED:confirmed');
    page.toggle(true);
    assert.ok(!page.written().some((name) => name.startsWith('more')), 'the hidden control is released');
    page.toggle(false);
    assert.ok(page.written().includes('more@expand'));
    assert.equal(createPage({ toggleLeft: 360 }).last('descriptionToggle'), 'APPLIED:confirmed');
    // One with a background hides text on purpose, and a blank is no text.
    assert.equal(createPage({ isOnText: true, toggleColor: 'rgb(240, 240, 240)' }).last('descriptionToggle'), 'BLOCKED:fits');
    assert.equal(createPage({ isOnText: true, text: ' \n' }).last('descriptionToggle'), 'BLOCKED:fits');
    const useless = createPage({ isOnText: true, moreWorks: false });
    assert.ok(useless.events.descriptionToggle.includes('RELEASED:still-on-text'));
    assert.ok(!useless.written().includes('more@expand'));
});

test('the closed chat can be opened in its whole frame, by its own control', () => {
    const page = createPage({ closed: true });
    assert.equal(page.last('chatToggle'), 'APPLIED:confirmed');
    assert.deepEqual(page.written().filter((name) => name.endsWith('@button')), ['chat-hit-base@button', 'chat-hit@button']);
    const inset = (side) => page.button.style.getPropertyValue(`--ynv-hit-${side}`);
    assert.deepEqual(['top', 'right', 'bottom', 'left'].map(inset), ['-6px', '-123px', '-6px', '-122px']);
    const { writes } = page.button;
    page.window.emit('resize');
    page.wait();
    assert.equal(page.button.writes, writes, 'quiet');
    page.change({ closed: false });
    assert.deepEqual(page.written().filter((name) => name.endsWith('@button')), []);
    page.change({ closed: true });
    assert.equal(page.last('chatToggle'), 'APPLIED:confirmed');
});

test('the area is left alone when it fits, is shared, covered or has no effect', () => {
    const last = (options) => createPage({ closed: true, ...options }).last('chatToggle');
    assert.equal(last({ button: [362, 10, 391, 44] }), 'BLOCKED:hit-matches');
    assert.equal(last({ others: 1 }), 'BLOCKED:other-controls');
    assert.equal(last({ twins: 1 }), 'BLOCKED:capability:chatToggle:AMBIGUOUS');
    assert.equal(last({ isLoaded: true }), 'BLOCKED:chat:OPEN');
    assert.equal(last({ closed: false }).startsWith('BLOCKED:capability'), true);
    const useless = createPage({ closed: true, hitWorks: false });
    assert.ok(useless.events.chatToggle.includes('RELEASED:hit-not-effective'));
    assert.deepEqual(useless.written().filter((name) => name.endsWith('@button')), []);
    // Something else on top says nothing about the control.
    assert.equal(last({ cover: new FakeElement('div') }), 'APPLIED:confirmed');
});

test('while the page is too wide the area is taken away, so the column is measured without it', () => {
    const page = createPage({ closed: true, overflow: 24 });
    assert.equal(page.last('chatToggle'), 'BLOCKED:page-too-wide');
    page.change({ overflow: 0 });
    assert.ok(page.written().includes('chat-hit@button'));
    page.css.overflow = 24;
    page.window.emit('resize');
    page.browser.runFrame(); // in the very measurement that finds it
    assert.ok(!page.written().includes('chat-hit@button'));
    // If it were the cause itself, it would not be tried forever.
    const loop = createPage({ closed: true, hitWidens: true });
    for (let i = 0; i < 6; i += 1) { loop.window.emit('resize'); loop.wait(); }
    assert.equal(loop.last('chatToggle'), 'STOPPED:did-not-last');
    assert.equal(loop.events.chatToggle.filter((event) => event.startsWith('APPLIED')).length, 2);
    assert.ok(!loop.written().includes('chat-hit@button'));
});

test('landscape, a wide page, two columns, fullscreen and another page undo everything', () => {
    for (const leave of [
        ({ browser, window }) => { Object.assign(window.screen, { width: 900, height: 411 }); browser.document.clientHeight = 300; browser.resizeTo(700); },
        ({ browser }) => { browser.document.clientHeight = 2000; browser.resizeTo(801); },
        ({ root, window }) => { root.querySelector('#columns').append(new FakeElement('div', { id: 'secondary', rect: [300, 400, 100, 400] })); window.emit('resize'); },
        ({ browser }) => browser.setFullscreen(browser.document),
        ({ browser }) => browser.navigate('https://www.youtube.com/')
    ]) {
        const page = createPage({ closed: true, isOnText: true });
        assert.ok(page.written().length >= 7, page.written().join());
        leave(page);
        page.wait();
        assert.deepEqual(page.written(), []);
        assert.equal(page.details.getAttribute('style'), null);
    }
});

test('parts that are missing or found twice are left alone, and the others still work', () => {
    const page = createPage();
    page.details.append(new FakeElement('h1', { rect: [500, 8, 395, 56] }));
    page.window.emit('resize');
    page.wait();
    assert.equal(page.last('titleText'), 'RELEASED:capability:title:AMBIGUOUS');
    assert.ok(page.written().includes('details-card@ytd-watch-metadata'));
    const alone = createPage({ chat: false });
    assert.equal(alone.last('chatCard'), 'BLOCKED:capability:chatFrame:MISSING');
    assert.equal(alone.lifecycle.getCurrent().capabilities.chatCard.state, 'UNSUPPORTED');
    alone.root.querySelector('#primary').id = 'other';
    alone.window.emit('resize');
    alone.wait();
    assert.match(alone.last('titleText'), /capability:column:MISSING/);
    assert.deepEqual(alone.written(), []);
});

test('someone else changing a value is respected', () => {
    const page = createPage();
    page.title.attributes['data-ynv-title'] = 'other';
    page.window.emit('resize');
    page.wait();
    assert.equal(page.title.getAttribute('data-ynv-title'), 'other');
});

test('another title in the same size is noticed, other text is not', () => {
    const page = createPage({ titleLines: 2 });
    const record = (target) => ({ type: 'childList', target, addedNodes: [{ nodeType: 3 }], removedNodes: [] });
    assert.equal(page.adapter.isRelevantMutation(record(page.title)), true);
    assert.equal(page.adapter.isRelevantMutation(record(page.description)), false);
});

test('a touch is told as one word, and only a closed chat is followed', () => {
    const page = createPage({ closed: true });
    const own = new FakeElement('div', { id: 'own' });
    const tap = (target, clientX, clientY) => page.adapter.describeTap({ target, clientX, clientY });
    assert.deepEqual(tap(page.button, 200, 380), { on: 'TOGGLE', at: [49, 42] });
    assert.deepEqual(tap(page.chat, 20, 380), { on: 'FRAME', at: [3, 42] });
    assert.equal(tap(own, 200, 380).on, 'COVERED');
    assert.deepEqual(tap(page.title, 20, 430), { on: 'DETAILS', at: null });
    assert.deepEqual(tap(page.root, 20, 900), { on: 'OTHER', at: null });
    assert.equal(page.adapter.isChatIframe(page.iframe), false, 'not there while it is closed');
    const { window, document } = page;
    const other = createAdapter({ window, document, readsDetails: true, isOwnOverlay: ({ id }) => id === 'own' });
    assert.equal(other.describeTap({ target: own, clientX: 200, clientY: 380 }).on, 'OWN_OVERLAY');
    const isCollapsed = () => page.lifecycle.getCurrent().snapshot.parts.chatFrame.isCollapsed;
    assert.equal(isCollapsed(), true);
    page.change({ closed: false });
    assert.equal(isCollapsed(), false);
});

const closedState = { isClosed: true, frame: { height: 48, isCollapsed: true }, isIframeShown: false };
const state = (height, isIframeShown) => ({ isClosed: !isIframeShown, frame: { height, isCollapsed: false }, isIframeShown });

test('the steps of opening the chat are told apart, and what is unknown is said', () => {
    const log = createChatOpenLog();
    log.measured(0, closedState);
    log.tap(100, 'pointerdown', { on: 'TOGGLE', at: null }, 12);
    log.tap(160, 'click', { on: 'TOGGLE', at: null }, 1);
    log.measured(180, { ...closedState, frame: { height: 60, isCollapsed: true } });
    log.measured(300, state(400, false));
    log.loaded(900);
    log.measured(950, state(400, true));
    assert.deepEqual(log.describe(1000).rows, [[100, 'TOGGLE', 12, 60, 200, 200, 850, 800, 'OPENED', null, null, null, null, 'TOGGLE', ['NOT_SHOWN', null, null]]]);
    log.tap(1000, 'pointerdown', { on: 'OTHER', at: null }, 1);
    log.measured(1100, closedState);
    assert.equal(log.describe().rows.length, 1, 'touches of an open chat are not followed');
    log.tap(1200, 'pointerdown', { on: 'TOGGLE', at: null }, 1);
    log.tap(1250, 'pointercancel', { on: 'TOGGLE', at: null }, 1);
    log.tap(1260, 'click', { on: 'TOGGLE', at: null }, 1);
    log.tap(1300, 'pointerdown', { on: 'OTHER', at: null }, 1);
    log.tap(1400, 'pointerdown', { on: 'OWN_OVERLAY', at: null }, 1);
    log.tap(1500, 'pointerdown', { on: 'OTHER', at: null }, 1);
    assert.equal(log.describe().rows.length, 4, 'a touch elsewhere counts once it has opened the chat');
    log.measured(1600, state(400, true));
    const { rows, counts } = log.describe();
    assert.deepEqual(rows.map(([, on, , click]) => [on, click]), [['TOGGLE', 60], ['TOGGLE', 'CANCELLED'],
        ['TOGGLE_WITHOUT_TOUCH', 0], // with a keyboard, after the touch had become a swipe
        ['OWN_OVERLAY', 'NOT_OBSERVED'], ['OTHER', 'NOT_OBSERVED']]);
    assert.deepEqual(counts, { TOGGLE: 2, CANCELLED: 1, OTHER: 2, OWN_OVERLAY: 1 });
    const other = createChatOpenLog();
    other.measured(0, { isClosed: true, frame: { height: 48, isCollapsed: false }, isIframeShown: false });
    other.tap(10, 'click', { on: 'TOGGLE', at: null }, 1);
    assert.deepEqual(other.describe(20).rows, [[10, 'TOGGLE_WITHOUT_TOUCH', 1, 0, 'UNKNOWN', 'NOT_OBSERVED', 'NOT_OBSERVED', 'NOT_OBSERVED', 'WAITING', null, null, null, null, 'TOGGLE', ['NOT_SHOWN', null, null]]]);
    for (let i = 0; i < 20; i += 1) other.tap(i, 'pointerdown', { on: 'FRAME', at: null }, 1);
    assert.equal(other.describe().rows.length, 8);
});

// The structure that was seen on public pages in Chrome 159, not on the device: one
// card in the details that is a control as a whole, and a chat without a box.
function createEntryPage(options = {}) {
    const page = createPage({
        closed: true, ...Object.fromEntries(['description', 'descriptionRadius', 'descriptionFace', 'cardWorks'].filter((name) => name in options).map((name) => [name, options[name]]))
    });
    const css = {
        isOpen: false, hosts: 1, isControl: true, isDisabled: null, buttons: 1, face: { backgroundColor: 'rgba(0, 0, 0, 0.05)', borderTopLeftRadius: '12px' },
        top: 702, below: false, pseudo: null, isPositioned: false, hitWorks: true, ...options
    };
    const make = (tag, id, rect, children = []) => allowWrites(new FakeElement(tag, { id, rect, children }));
    const define = (element, name, get) => Object.defineProperty(element, name, { get, set() {}, configurable: true });
    const isOn = (element, name) => element.getAttribute(`data-ynv-${name}`) === 'active';
    const buttons = Array.from({ length: css.buttons }, () => make(css.button ?? 'button', '', [css.top + 48, 300, 92, 24]));
    const text = make('span', '', [css.top + 40, 56, 230, 40]);
    const hosts = Array.from({ length: css.hosts }, () => make('yt-video-metadata-carousel-view-model', '', [css.top, 8, 395, 92], [text, ...buttons]));
    const [host] = hosts;
    if (css.isControl) host?.setAttribute('role', 'button');
    for (const item of hosts) define(item, 'computed', () => ({ ...css.face, ...(isOn(item, 'entry-card') && { backgroundColor: 'rgb(1, 1, 1)', borderTopLeftRadius: '12px' }), ...page.cardOf(item) }));
    for (const button of buttons) {
        define(button, 'disabled', () => css.isDisabled ?? css.isOpen);
        define(button, 'computed', () => ({ position: 'static' }));
    }
    const box = make('div', css.box ?? 'teaser-carousel', [css.top, 8, 395, 92], hosts);
    const { chat, details, description, iframe } = page;
    description.rect = [560, 8, 395, 130];
    details.append(box);
    if (css.below) details.append(make('div', '', [css.top + 100, 8, 395, 30]));
    define(details, 'rect', () => [420, 8, 395, css.top + 92 - 420 + (css.below ? 38 : 0)]);
    define(chat, 'rect', () => (css.isOpen ? [340, 8, 395, 56] : null));
    define(iframe, 'rect', () => (css.isOpen ? [340, 8, 395, 56] : null));
    if (css.chats === 2) page.root.append(make('ytd-live-chat-frame', '', null));
    if (css.chats === 0) page.primary.children = page.primary.children.filter((child) => child !== chat);
    page.root.querySelector('#comments').rect = [css.top + 154, 8, 395, 500];
    const { getComputedStyle } = page.window;
    page.window.getComputedStyle = (element, pseudo) => {
        if (element !== details || pseudo !== '::before') return pseudo ? {} : { ...getComputedStyle(element), ...(element === details && { position: css.isPositioned ? 'relative' : isOn(details, 'split-base') ? 'relative' : 'static' }) };
        return isOn(details, 'details-split') && css.splitWorks !== false ? { content: '""', boxShadow: '0 0 0 6px red' } : { content: css.pseudo ?? 'none', boxShadow: 'none' };
    };
    page.document.elementsFromPoint = (x, y) => {
        if (css.cover) return [css.cover];
        const within = ({ rect: [t, l, w, h] }) => x >= l && x <= l + w && y >= t && y <= t + h;
        if (!host || !within(host)) return [page.root];
        return [buttons.find((button) => within(button) || (css.hitWorks && isOn(button, 'chat-hit'))) ?? host];
    };
    Object.assign(page, {
        entry: css, host, buttons, text, box,
        set(next) {
            Object.assign(css, next);
            page.setCss({ closed: !css.isOpen });
            page.wait();
        },
        marks: () => page.written().concat([host, ...buttons].filter(Boolean).flatMap(({ tag, attributes }) => Object.keys(attributes)
            .filter((name) => name.startsWith('data-ynv')).map((name) => `${name.slice(9)}@${tag}`)))
    });
    page.set({});
    return page;
}

test('the entry of a chat without a box is a card of its own, and no control is changed', () => {
    const page = createEntryPage();
    assert.equal(page.lifecycle.getCurrent().snapshot.elements.nativeChat.status, 'NOT_RENDERED');
    const closed = ['details-split@ytd-watch-metadata', 'flat@description', 'split-base@ytd-watch-metadata', 'title@h1'];
    assert.deepEqual(page.marks(), closed);
    // The surface ends 8px above the entry: 92 + 8, and what is painted below the box.
    assert.equal(page.details.style.getPropertyValue('--ynv-card-cut'), '106px');
    for (let round = 0; round < 5; round += 1) {
        page.set({ isOpen: true });
        assert.ok(page.marks().includes('details-split@ytd-watch-metadata'), 'the entry stays, and so does the card');
        page.set({ isOpen: false });
        assert.deepEqual(page.marks(), closed);
    }
    const { writes } = page.details;
    for (let i = 0; i < 5; i += 1) page.set({});
    assert.equal(page.details.writes, writes, 'quiet');
});

test('only an entry that is surely the last part of the details gets a card of its own', () => {
    for (const options of [{ hosts: 0, buttons: 0 }, { hosts: 2 }, { chats: 2 }, { chats: 0 }, { below: true }, { top: 694 }, { pseudo: '"x"' }, { box: 'other' }]) {
        const page = createEntryPage(options);
        const marks = page.marks();
        assert.ok(marks.includes('details-card@ytd-watch-metadata'), JSON.stringify(options));
        assert.ok(!marks.some((mark) => /split|entry-card|chat-hit/.test(mark)), JSON.stringify(options));
    }
    const { elements } = createEntryPage({ hosts: 2 }).lifecycle.getCurrent().snapshot;
    assert.deepEqual([elements.chatEntry.status, elements.entryToggle.status], ['AMBIGUOUS', 'AMBIGUOUS']);
    const bare = createEntryPage({ face: {} });
    assert.ok(bare.marks().includes('entry-card@yt-video-metadata-carousel-view-model'));
    bare.set({});
    assert.ok(bare.marks().includes('entry-card@yt-video-metadata-carousel-view-model'), 'its own paint is not taken for that of the page');
    assert.ok(!createEntryPage({ isPositioned: true }).marks().includes('split-base@ytd-watch-metadata'));
    const broken = createEntryPage({ splitWorks: false });
    assert.match(broken.last('detailsCard'), /not-effective|failed-here-before/);
    assert.ok(!broken.marks().some((mark) => /details/.test(mark)));
});

test('the card follows an entry that comes, goes or gets other neighbours', () => {
    const page = createEntryPage();
    const inside = [page.box, page.host, page.text, ...page.buttons];
    const rects = inside.map(({ rect }) => rect);
    for (const element of inside) element.rect = null;
    page.set({});
    assert.ok(page.marks().includes('details-card@ytd-watch-metadata') && !page.marks().some((mark) => /split/.test(mark)));
    assert.equal(page.details.style.getPropertyValue('--ynv-card-cut'), '');
    inside.forEach((element, index) => { element.rect = rects[index]; });
    page.set({});
    assert.ok(page.marks().includes('details-split@ytd-watch-metadata') && !page.marks().includes('details-card@ytd-watch-metadata'));
    page.change({ closed: true });
    page.browser.navigate('https://www.youtube.com/');
    page.wait();
    assert.deepEqual(page.marks(), []);
    assert.equal(page.details.getAttribute('style'), null);
});

test('no control in the details is ever made larger, whatever the entry looks like', () => {
    for (const options of [
        {}, { isControl: false }, { isControl: false, button: 'a' }, { button: 'a' }, { isControl: false, isDisabled: true },
        { isControl: false, buttons: 2 }, { buttons: 2 }, { isControl: false, buttons: 0 }, { isControl: false, chats: 2 }, { isControl: false, chats: 0 }
    ]) {
        const page = createEntryPage(options);
        for (const isOpen of [false, true, false]) {
            page.set({ isOpen });
            assert.ok(!page.marks().some((mark) => /hit/.test(mark)), JSON.stringify(options));
        }
        for (const element of [page.host, ...page.buttons]) assert.ok(!/ynv-hit/.test(element.getAttribute('style') ?? ''));
        // The card of its own does not depend on the control.
        assert.equal(page.marks().includes('details-split@ytd-watch-metadata'), !('chats' in options), JSON.stringify(options));
    }
});

test('a touch on the entry is told apart by what it has met', () => {
    const page = createEntryPage();
    const drawer = new FakeElement('tp-yt-app-drawer', { id: 'guide' });
    const own = new FakeElement('div', { id: 'own' });
    const { window, document } = page;
    const adapter = createAdapter({ window, document, diagnose: createDiagnosticReads, trace: true, readsColumn: true, readsDetails: true, isOwnOverlay: ({ id }) => id === 'own' });
    const tap = (target, clientX = 205, clientY = 748) => adapter.describeTap({ target, clientX, clientY });
    assert.deepEqual(tap(page.text), { on: 'ENTRY_CARD', at: [50, 50] });
    assert.equal(tap(page.buttons[0]).on, 'ENTRY_BUTTON');
    assert.deepEqual(tap(drawer, 12), { on: 'ENTRY_SIDE_DRAWER', at: [1, 50] });
    assert.equal(tap(own).on, 'ENTRY_OWN_OVERLAY');
    assert.equal(tap(page.root).on, 'ENTRY_COVERED');
    assert.equal(tap(drawer, 12, 500).on, 'OTHER');
    page.entry.isDisabled = true;
    assert.equal(tap(page.buttons[0]).on, 'ENTRY_DISABLED_BUTTON');
    page.entry.isDisabled = false;
    page.host.attributes.role = undefined;
    assert.equal(tap(page.text).on, 'ENTRY_NO_CONTROL');
    assert.equal(tap(page.buttons[0]).on, 'ENTRY_OTHER_CONTROL', 'not known to open the chat');
    const linked = createEntryPage({ button: 'a' });
    assert.equal(linked.adapter.describeTap({ target: linked.buttons[0], clientX: 340, clientY: 760 }).on, 'ENTRY_LINK');
    page.entry.isDisabled = true;
    page.host.tag = 'other';
    page.host.localName = 'other';
    assert.equal(tap(page.text).on, 'CANDIDATE', 'an unknown structure is still told');
    const view = adapter.describeParts();
    assert.equal(view.entry.status, 'MEASURED');
    assert.equal(view.entry.across.length, 7);
    assert.deepEqual(view.entry.rows.map(([depth, tag, , notes]) => [depth, tag, notes]), [[0, 'div', ''], [2, 'button', 'CONTROL DISABLED']]);
});

test('the button of the diagnosis is told where the entry is', () => {
    const page = createEntryPage();
    const { top, height, isClosed } = page.diagnostics.getChatBox();
    assert.deepEqual([top, height, isClosed], [702, 92, true]);
    page.set({ isOpen: true });
    assert.deepEqual([page.diagnostics.getChatBox().top, page.diagnostics.getChatBox().isClosed], [340, false]);
});

test('touches that do not open the chat are kept with what is known, and nothing else is called a failure', () => {
    const log = createChatOpenLog();
    const closed = { isClosed: true, frame: null, isIframeShown: false, target: 'a' };
    const hit = (on, at = [50, 50]) => ({ on, at });
    const row = (now) => log.describe(now).rows.at(-1);
    const result = (now) => row(now)[8];
    log.measured(0, closed);
    log.tap(100, 'pointerdown', hit('ENTRY_CARD'), 1, { point: [10, 10], sinceScroll: 40, sinceTouch: 900 });
    assert.equal(result(200), 'WAITING');
    assert.equal(result(1200), 'NO_CLICK');
    log.tap(160, 'click', hit('ENTRY_CARD'), 1, { point: [13, 14], isPrevented: () => false });
    assert.equal(result(3000), 'WAITING');
    assert.equal(result(3200), 'NOT_OPENED');
    assert.deepEqual(row(3200).slice(9), [[50, 50], 5, 40, 900, 'ENTRY_CARD', ['NOT_SHOWN', null, null]]);
    // The next touch, soon and late.
    log.tap(500, 'pointerdown', hit('ENTRY_BUTTON'), 1);
    assert.equal(log.describe(9000).rows[0][8], 'INTERRUPTED');
    let isPrevented = false; // as long as the handlers of the page have not run
    let reads = 0;
    log.tap(550, 'click', hit('ENTRY_BUTTON'), 1, { isPrevented: () => { reads += 1; return isPrevented; } });
    isPrevented = true;
    log.tap(590, 'click', { on: 'OTHER', at: null }, 1, { isPrevented: () => false }); // on the panel, for the copy
    assert.equal(result(600), 'CLICK_DEFAULT_PREVENTED');
    log.tap(5000, 'pointerdown', hit('ENTRY_CARD'), 1, { point: [0, 0] });
    assert.equal(log.describe(5000).rows[1][8], 'CLICK_DEFAULT_PREVENTED');
    assert.equal(reads, 1, 'and let go');
    log.tap(5050, 'pointercancel', hit('ENTRY_CARD'), 1, { point: [0, 20] });
    assert.deepEqual([result(5100), row(5100)[10]], ['CANCELLED', null]);
    // Another video ends it, and its chat is not that of the touch.
    log.tap(6000, 'pointerdown', hit('ENTRY_CARD'), 1);
    log.measured(6100, { isClosed: false, frame: { height: 400, isCollapsed: false }, isIframeShown: true, target: 'b' });
    assert.equal(result(9000), 'INTERRUPTED');
    log.tap(9000, 'pointerdown', hit('ENTRY_DISABLED_BUTTON'), 1);
    assert.equal(log.describe(9000).counts['ENTRY_DISABLED_BUTTON:WHILE_OPEN'], 1);
    log.measured(9100, { ...closed, target: 'b' });
    log.tap(9200, 'pointerdown', hit('ENTRY_CARD'), 1);
    log.tap(9250, 'click', hit('ENTRY_CARD'), 1);
    log.measured(9300, { isClosed: false, frame: { height: 400, isCollapsed: false }, isIframeShown: true, target: 'b' });
    assert.equal(result(9400), 'OPENED');
    // Touches elsewhere leave first.
    log.measured(9500, { ...closed, target: 'b' });
    for (let i = 0; i < 12; i += 1) log.tap(10000 + i, 'pointerdown', hit('DETAILS', null), 1);
    const words = log.describe(20000).rows.map(([, on]) => on);
    assert.equal(words.length, 8);
    assert.equal(words.filter((on) => on.startsWith('ENTRY')).length, 5);
});

test('a click is told by what it has met, and never credited to a touch of something else', () => {
    const closed = { isClosed: true, frame: null, isIframeShown: false, target: 'a' };
    const opened = { isClosed: false, frame: { height: 400, isCollapsed: false }, isIframeShown: true, target: 'a' };
    const run = (down, click, { isOpened = false, ids = [7, 7] } = {}) => {
        const log = createChatOpenLog();
        log.measured(0, closed);
        log.tap(100, 'pointerdown', { on: down, at: null }, 1, { pointerId: ids[0] });
        log.tap(150, 'click', { on: click, at: null }, 1, { pointerId: ids[1], isPrevented: () => false });
        if (isOpened) log.measured(300, opened);
        return log.describe(9000).rows.map((row) => [row[1], row[13], row[8]]);
    };
    assert.deepEqual(run('ENTRY_CARD', 'ENTRY_BUTTON', { isOpened: true }), [['ENTRY_CARD', 'ENTRY_BUTTON', 'OPENED']], 'the same card');
    assert.deepEqual(run('TOGGLE', 'FRAME'), [['TOGGLE', 'FRAME', 'NOT_OPENED']]);
    for (const isOpened of [false, true]) {
        assert.deepEqual(run('ENTRY_CARD', 'DETAILS', { isOpened }), [['ENTRY_CARD', 'DETAILS', 'CLICK_ON_OTHER_TARGET']]);
        assert.deepEqual(run('DETAILS', 'ENTRY_CARD', { isOpened }), [['DETAILS', 'ENTRY_CARD', 'CLICK_ON_OTHER_TARGET']]);
    }
    for (const other of ['ENTRY_LINK', 'ENTRY_OTHER_CONTROL', 'ENTRY_COVERED', 'ENTRY_OWN_OVERLAY', 'ENTRY_SIDE_DRAWER']) {
        assert.equal(run('ENTRY_CARD', other)[0][2], 'CLICK_ON_OTHER_TARGET', other);
    }
    // Not of this touch at all: from a script, a keyboard or another finger.
    assert.deepEqual(run('ENTRY_CARD', 'OTHER', { ids: [7, -1] }), [['ENTRY_CARD', 'NOT_OBSERVED', 'NO_CLICK']]);
    assert.deepEqual(run('ENTRY_CARD', 'ENTRY_CARD', { ids: [7, -1] }),
        [['ENTRY_CARD', 'NOT_OBSERVED', 'INTERRUPTED'], ['ENTRY_CARD_WITHOUT_TOUCH', 'ENTRY_CARD', 'NOT_OPENED']]);
});

test('eight touches without effect and the structure of the entry stay in the copy, however full it is', () => {
    const page = createEntryPage();
    const { diagnostics, host } = page;
    const parts = ['yt-carousel-title-view-model', 'yt-carousel-item-view-model', 'yt-text-carousel-item-view-model', 'button-view-model'];
    for (const tag of parts) host.append(new FakeElement(tag, { rect: [742.4, 20.5, 371.3, 40.2] }));
    for (let index = 0; index < 60; index += 1) page.set({ overflow: index % 2, isOpen: index % 3 === 0 });
    page.set({ isOpen: false });
    for (let index = 0; index < 8; index += 1) {
        const hit = { on: 'ENTRY_DISABLED_BUTTON', at: [100, 100] };
        diagnostics.recordTap('pointerdown', hit, 1234.56, { point: [1, 2], pointerId: index, sinceScroll: 123456.78, sinceTouch: 123456.78, wait: { isShown: true, left: 2100 } });
        diagnostics.recordTap('click', hit, 1234.56, { point: [400, 2], pointerId: index, isPrevented: () => true, wait: { isShown: true, left: 2040 } });
    }
    diagnostics.recordDetailsView(page.adapter.describeParts());
    const report = diagnostics.exportReport();
    const before = JSON.stringify(report);
    for (const limit of [LIMIT, 4200, 3900]) {
        const text = exportCompact(report, 'summary', { build: 'P2-3-R4-0123456789', boot: 'STARTED' }, limit);
        assert.ok(text.length <= limit, `${text.length}`);
        const { details, status } = JSON.parse(text);
        assert.equal(status, undefined, `something is left at ${limit}`);
        assert.equal(details.chatOpen.rows.length, 8);
        assert.ok(details.chatOpen.rows.every((row) => row[8] === 'CLICK_DEFAULT_PREVENTED' && row[13] === 'ENTRY_DISABLED_BUTTON' && row[14].join() === 'SHOWN,2100,2040'));
        assert.ok(details.view.entry.rows.length >= 6);
        assert.doesNotMatch(text, /AAAAAAAAAAA|youtube\.com|SECRET/);
    }
    assert.equal(JSON.stringify(report), before, 'leaving parts out does not change the report');
    // What is left out is told.
    const { omitted } = JSON.parse(exportCompact(report, 'summary', {}, 4200));
    assert.ok(omitted.boxes === 1 && !('chatOpen' in omitted) && !('entry' in omitted));
});

test('the summary holds the decisions, the boxes and no page data', () => {
    const page = createPage({ closed: true });
    page.diagnostics.recordTap('pointerdown', { on: 'TOGGLE', at: [50, 50] }, 3.456, { point: [1, 2] });
    page.diagnostics.recordDetailsView(page.adapter.describeParts());
    const text = page.diagnostics.exportCompact('summary');
    assert.ok(text.length <= LIMIT);
    assert.doesNotMatch(text, /AAAAAAAAAAA|youtube\.com/);
    const { details } = JSON.parse(text);
    assert.deepEqual(details.log.chatToggle.at(-1).slice(1), ['APPLIED', 'confirmed']);
    assert.equal(details.view.boxes.title.label, 'other');
    assert.deepEqual(details.view.candidates['#show-hide-button'], [1, 1]);
    assert.equal(details.chatOpen.rows[0][1], 'TOGGLE');
    assert.equal(page.diagnostics.getChatBox().isClosed, true);
    page.diagnostics.recordDetailsView({ status: 'ERROR', error: 'SECRET', errorType: 'TypeError' });
    assert.doesNotMatch(page.diagnostics.exportText(), /SECRET/);
});

test('the styles only paint, keep hidden what the page hides, and stay out of fullscreen', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/watch-details.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
    assert.ok(rules.length >= 11);
    // What the split surface needs to be painted behind the content, and no more.
    const base = rules.find(([selector]) => selector.includes('split-base'))[1];
    assert.equal(base.trim(), 'position: relative !important;');
    for (const [selector, body] of rules) {
        assert.ok(selector.split(/,\s*(?=:root)/).every((part) => part.startsWith(':root:not(:fullscreen) [data-ynv-')), selector);
        assert.doesNotMatch(body, /(?<!text-)overflow(-[xy])?:\s*(hidden|clip)|display:\s*none|visibility|opacity|pointer-events|zoom|scale/, selector);
        if (/card|ring|flat/.test(selector)) assert.doesNotMatch(body, /(^|[\s;])(width|height|margin|padding|border-width|border|position|display)\s*:/, selector);
        if (/more/.test(selector)) assert.doesNotMatch(body, /display/);
    }
});

// --- the name of the channel ---

test('the buttons go below the name only when a part of it is cut off', () => {
    const isApplied = (page) => page.owner.getAttribute('data-ynv-channel-row') === 'active';
    const page = createPage({ channel: 395 });
    assert.equal(page.owner.style.getPropertyValue('--ynv-channel-lead'), '52px');
    assert.ok(isApplied(page));
    assert.equal(page.events.channelRow.at(-1), 'APPLIED:confirmed');
    const { writes } = page.owner;
    for (let round = 0; round < 5; round += 1) page.change({});
    assert.equal(page.owner.writes, writes, 'quiet');
    for (const [options, reason] of [
        [{ nameWidth: 81 }, 'BLOCKED:not-cut'], [{ nameWidth: 83, pull: true }, 'BLOCKED:not-cut'],
        [{ ownerBox: 'div' }, 'BLOCKED:unknown-structure'], [{ ownerDisplay: 'block' }, 'BLOCKED:unknown-structure'],
        [{ detailsAbove: true, follows: true }, 'BLOCKED:above-chat']
    ]) {
        const other = createPage({ channel: 395, ...options });
        assert.ok(!isApplied(other), JSON.stringify(options));
        assert.equal(other.events.channelRow.at(-1), reason, JSON.stringify(options));
    }
    assert.ok(isApplied(createPage({ channel: 395, nameWidth: 85, pull: true })), 'more than what is pulled back');
    assert.ok(isApplied(createPage({ channel: 314 })), 'nothing is left for the name');
    assert.match(createPage().events.channelRow.at(-1), /^BLOCKED:capability.*channel:MISSING$/);
});

test('the name is left as it was when that does not help or costs something', () => {
    for (const [options, reason] of [
        [{ rowWorks: false }, 'still-cut'], [{ losesJoin: true }, 'controls-lost'], [{ rowWidens: true }, 'page-wider']
    ]) {
        const page = createPage({ channel: 395, ...options });
        assert.ok(page.events.channelRow.includes(`RELEASED:${reason}`), page.events.channelRow.join());
        assert.equal(page.owner.getAttribute('data-ynv-channel-row'), null);
        assert.equal(page.owner.getAttribute('style'), null);
    }
    const page = createPage({ channel: 395 });
    page.change({ detailsAbove: true, follows: true });
    assert.equal(page.owner.getAttribute('data-ynv-channel-row'), null, 'the chat has come below it');
    page.change({ detailsAbove: false, follows: false });
    assert.equal(page.owner.getAttribute('data-ynv-channel-row'), 'active');
    page.browser.setFullscreen(page.document);
    assert.equal(page.owner.getAttribute('data-ynv-channel-row'), null);
    assert.equal(page.owner.getAttribute('style'), null);
});

// --- colours that can be told apart ---

test('the colour of a card comes from what is really behind it', () => {
    assert.deepEqual(colors.parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
    assert.deepEqual(colors.parseColor('rgb(1 2 3 / 50%)'), [1, 2, 3, 0.5]);
    assert.deepEqual(colors.parseColor('color(srgb 1 0 0.2)'), [255, 0, 51, 1]);
    for (const text of [undefined, '', 'red', 'color(display-p3 1 0 0)', 'rgb(1, 2)', 'rgb(a, b, c)']) assert.equal(colors.parseColor(text), null, text);
    const dark = { behind: ['rgb(15, 15, 15)'], text: 'rgb(241, 241, 241)' };
    const light = { behind: ['rgb(255, 255, 255)'], text: 'rgb(15, 15, 15)' };
    assert.equal(colors.planSurface(dark), 'rgb(40, 40, 40)');
    assert.equal(colors.planSurface(light), 'rgb(240, 240, 240)');
    assert.equal(colors.planSurface({ text: dark.text }), 'rgb(40, 40, 40)', 'only the text tells the theme');
    assert.equal(colors.planSurface({}), 'rgb(240, 240, 240)');
    // The nearest is on top of the others.
    assert.deepEqual(colors.findGround({ behind: ['rgba(255, 255, 255, 0.5)', 'rgb(0, 0, 0)'] }).map(Math.round), [128, 128, 128]);
    for (const [fill, isDistinct] of [['rgba(255, 255, 255, 0.1)', true], ['rgba(255, 255, 255, 0.04)', false], ['rgb(15, 15, 15)', false], ['rgb(40, 40, 40)', true], ['', false]]) {
        assert.equal(colors.isDistinct({ ...dark, fill }), isDistinct, fill);
    }
    for (const [fill, isDistinct] of [['rgba(0, 0, 0, 0.05)', true], ['rgba(0, 0, 0, 0.03)', false], ['rgb(255, 255, 255)', false]]) {
        assert.equal(colors.isDistinct({ ...light, fill }), isDistinct, fill);
    }
    for (const face of [{ ...dark, fill: 'rgb(40, 40, 40)' }, { ...light, fill: 'rgb(240, 240, 240)' }, { ...dark, fill: '' }, { ...light, fill: '' }]) {
        assert.ok(colors.contrast(colors.parseColor(colors.pickAccent(face)).slice(0, 3), colors.findSurface(face)) >= 3);
    }
});

test('a background that looks like the page makes no card, and one that can be seen stays', () => {
    const same = createPage({ detailsFrame: { backgroundColor: 'rgb(255, 255, 255)', borderTopLeftRadius: '12px' } });
    assert.equal(same.details.getAttribute('data-ynv-details-card'), 'active');
    assert.equal(same.details.style.getPropertyValue('--ynv-card-surface'), 'rgb(240, 240, 240)');
    const seen = createPage({ detailsFrame: { backgroundColor: 'rgb(230, 230, 230)', borderTopLeftRadius: '12px' } });
    assert.equal(seen.events.detailsCard.at(-1), 'BLOCKED:already-card');

    const frame = (chatFrame, closed = true) => createPage({ closed, chatFrame: { borderTopLeftRadius: '12px', ...chatFrame } });
    const blended = frame({ backgroundColor: 'rgb(255, 255, 255)', borderTopWidth: '1px' });
    assert.equal(blended.chat.getAttribute('data-ynv-chat-card'), 'active');
    assert.equal(blended.chat.getAttribute('data-ynv-chat-ring'), null, 'no second line');
    assert.equal(blended.chat.style.getPropertyValue('--ynv-card-surface'), 'rgb(240, 240, 240)');
    assert.equal(frame({ backgroundColor: 'rgba(0, 0, 0, 0.05)' }).events.chatCard.at(-1), 'BLOCKED:already-card');
    assert.equal(frame({ backgroundColor: 'rgb(255, 255, 255)' }, false).events.chatCard.at(-1), 'BLOCKED:already-card', 'an open chat hides it');
    const entry = createEntryPage({ face: { backgroundColor: 'rgb(255, 255, 255)', borderTopLeftRadius: '12px' } });
    assert.ok(entry.marks().some((mark) => mark.startsWith('entry-card@')));
});

test('the cards follow the theme without waiting', () => {
    const page = createPage({ closed: true });
    const { document, window } = page;
    const surfaces = () => [page.details, page.chat].map((box) => box.style.getPropertyValue('--ynv-card-surface'));
    assert.deepEqual(surfaces(), ['rgb(240, 240, 240)', 'rgb(240, 240, 240)']);
    const [theme] = page.adapter.getMutationTargets();
    assert.equal(theme.target, document.documentElement);
    assert.deepEqual(theme.options, { attributes: true, attributeFilter: ['dark'] });
    assert.ok(page.adapter.isRelevantMutation({ type: 'attributes', target: theme.target }));
    document.documentElement.computed = { backgroundColor: 'rgb(15, 15, 15)' };
    window.emit('resize');
    while (page.browser.frames.size) page.browser.runFrame();
    assert.deepEqual(surfaces(), ['rgb(40, 40, 40)', 'rgb(40, 40, 40)'], 'with the first measurement');
});

test('the page is seen between the closed chat and the details below it', () => {
    const spread = (page) => ['x', 'y', 'spread'].map((name) => page.details.style.getPropertyValue(`--ynv-card-${name}`));
    const [, y, size] = spread(createPage({ closed: true })).map(Number.parseFloat); // 12px below the chat
    assert.equal(size - y, 4);
    const [, openY, openSize] = spread(createPage({ gap: 12 })).map(Number.parseFloat);
    assert.ok(openSize - openY > 4, 'an open chat is not a card beside it');
});

// --- telling on the entry that a tap may not work yet ---

function createWaitPage({ calm = false, heading = [742 - 28, 20, 130, 20], ...options } = {}) {
    const page = createEntryPage(options);
    const { host, window, document, browser } = page;
    const clock = { now: 10000 };
    window.performance = { now: () => clock.now };
    window.matchMedia = () => ({ matches: calm });
    document.visibilityState = 'visible';
    const words = { nodeType: 3, data: 'heading', rect: heading };
    const title = new FakeElement('yt-carousel-title-view-model', { rect: heading && [heading[0], 20, 371, 20] });
    title.computed = { color: 'rgb(15, 15, 15)' };
    title.childNodes = heading ? [words] : [];
    if (heading) host.append(title);
    document.createRange = () => {
        let node = null;
        return {
            selectNodeContents(next) { node = next; },
            getClientRects() {
                const [top, left, width, height] = node.rect ?? [640, 20, 371, 20];
                return [{ top, left, width, height }];
            }
        };
    };
    page.set({});
    const told = entryWait.createEntryWait({ window, lifecycle: page.lifecycle, adapter: page.adapter, controller: page.controller });
    const pathOf = (node) => { const path = []; for (let box = node; box; box = box.parentNode) path.push(box); return path; };
    const read = (name) => host.style.getPropertyValue(`--ynv-wait-${name}`);
    Object.assign(page, {
        clock, told, title, read,
        touch(target = page.title0, isTrusted = true) { browser.emitDocument('touchend', target, { isTrusted, composedPath: () => pathOf(target) }); },
        at(ms) { clock.now += ms; return page; },
        animation(type, name) { browser.emitDocument(type, host, { animationName: name }); },
        turn: () => host.getAttribute('data-ynv-wait-line') ?? host.getAttribute('data-ynv-wait-text'),
        waitMarks: () => Object.keys(host.attributes).filter((name) => name.startsWith('data-ynv-wait')).sort().map((name) => name.slice(9)),
        tap(on = 'ENTRY_CARD', { ids = [1, 1], isTouch = true, press = 60 } = {}) {
            const first = told.tapped('pointerdown', on, { pointerId: ids[0], isTouch });
            clock.now += press;
            return [first, told.tapped('click', on, { pointerId: ids[1], isTouch })];
        }
    });
    page.title0 = page.root.querySelector('#title');
    return page;
}
const page0 = () => createWaitPage();
const ALL_MARKS = ['wait-base', 'wait-line', 'wait-text'];

test('a touch elsewhere shows the line and the words for the time that is left, and nothing moves', () => {
    const page = createWaitPage();
    const before = page.marks();
    assert.deepEqual(page.waitMarks(), []);
    page.touch();
    assert.deepEqual(page.waitMarks(), ALL_MARKS);
    assert.deepEqual([page.read('time'), page.read('share'), page.read('color')], ['2500ms', '1', 'rgb(15, 15, 15)']);
    assert.deepEqual([page.read('accent'), page.read('lift')], ['rgb(6, 95, 212)', '4px'], 'a colour of its own, clear of the edge');
    assert.deepEqual([page.read('top'), page.read('height'), page.read('right')], ['12px', '20px', '12px']);
    const { writes } = page.host;
    for (let round = 0; round < 5; round += 1) page.at(200).set({});
    assert.equal(page.host.writes, writes, 'measuring again does not start it again');
    page.animation('animationend', `ynv-wait-line-${page.turn()}`);
    assert.deepEqual(page.waitMarks(), []);
    assert.deepEqual(page.marks(), before);
    assert.equal(page.host.getAttribute('style'), null);
    page.at(200).set({});
    assert.deepEqual(page.waitMarks(), [], 'once for each touch');
});

test('only a real touch elsewhere that reached the document counts, and each one starts anew', () => {
    const page = createWaitPage();
    page.touch(page.title0, false);
    assert.deepEqual([page.waitMarks(), page.tap()[0].left], [[], null], 'not a real one');
    for (const target of [page.text, page.host, page.details, page.root]) {
        page.touch(target);
        assert.deepEqual(page.waitMarks(), [], target.tag);
        assert.equal(page.tap()[0].left, null);
    }
    for (const type of ['scroll', 'wheel', 'click', 'keydown']) page.browser.emitDocument(type, page.title0, { isTrusted: true });
    assert.deepEqual(page.waitMarks(), []);
    page.touch();
    const first = page.turn();
    page.at(1000).touch();
    assert.notEqual(page.turn(), first);
    assert.deepEqual([page.read('time'), page.waitMarks()], ['2500ms', ALL_MARKS]);
    page.animation('animationcancel', `ynv-wait-line-${first}`);
    assert.deepEqual(page.waitMarks(), ALL_MARKS, 'the end of the one before is not that of this one');
    page.animation('animationend', 'fade');
    assert.deepEqual(page.waitMarks(), ALL_MARKS);
    page.at(500).tap();
    assert.equal(page.tap()[0].left, 2500 - 500 - 60, 'taps on the card do not prolong it');
    page.touch(page.details);
    assert.deepEqual(page.waitMarks(), [], 'the click fits a touch around the card');
});

test('only on the one enabled entry of a closed chat, and only where there is room', () => {
    for (const options of [{ hosts: 2 }, { chats: 2 }, { chats: 0 }, { isControl: false }, { buttons: 2 }, { isDisabled: true }, { button: 'a', isControl: false }]) {
        const page = createWaitPage(options);
        page.touch();
        assert.deepEqual(page.waitMarks(), [], JSON.stringify(options));
    }
    const link = createWaitPage();
    link.host.setAttribute('role', 'link');
    link.set({});
    link.touch();
    assert.deepEqual(link.waitMarks(), []);
    const unmarked = createWaitPage();
    delete unmarked.chat.attributes.collapsed;
    unmarked.window.emit('resize');
    while (unmarked.browser.frames.size) unmarked.browser.runFrame();
    unmarked.touch();
    assert.deepEqual(unmarked.waitMarks(), [], 'not being rendered does not mean closed');

    // Each condition by itself: several of them often fail together.
    const good = page0().lifecycle.getCurrent().snapshot;
    const block = (entry = {}, other = {}) => entryWait.findBlock({ ...good, ...other, parts: { ...good.parts, chatEntry: { ...good.parts.chatEntry, ...entry } } });
    assert.equal(block(), null);
    assert.equal(block({ chats: 2 }), 'not-one-chat');
    assert.equal(block({ isChatCollapsed: false }), 'chat:not-collapsed');
    assert.match(block({}, { elements: createEntryPage({ isOpen: true }).lifecycle.getCurrent().snapshot.elements }), /^chat:(OPEN|COLLAPSED)$/);
    assert.match(block({}, { clientViewport: { width: 900, height: 600 } }), /portrait|viewport/);
    const place = { status: 'MEASURED', heading: { top: 0, height: 16, start: 0, end: 300 } };
    assert.deepEqual(entryWait.planLook(place, false), { hasLine: true, hasText: true });
    assert.deepEqual(entryWait.planLook({ ...place, heading: { ...place.heading, height: 15 } }, false), { hasLine: true, hasText: false });

    const marksOf = (options, prepare = () => {}) => {
        const page = createWaitPage(options);
        prepare(page);
        page.touch();
        return page.waitMarks();
    };
    assert.deepEqual(marksOf({ heading: [714, 20, 236, 20] }), ['wait-line'], 'a long heading');
    assert.deepEqual(marksOf({ heading: [714, 20, 235, 20] }), ALL_MARKS);
    assert.deepEqual(marksOf({ heading: null }), ['wait-line']);
    const liftOf = (prepare) => {
        const page = createWaitPage();
        prepare(page);
        page.touch();
        return page.read('lift');
    };
    assert.equal(liftOf(({ box }) => { box.rect = [702, 8, 395, 82]; box.computed = { overflowY: 'hidden' }; }), '14px', 'above the end of what is seen');
    assert.equal(liftOf(({ text }) => { text.rect = [742, 56, 230, 47]; text.computed = { backgroundColor: 'rgb(1, 1, 1)' }; }), '0px', 'no room for more');
    assert.deepEqual(marksOf({ calm: true }), ['wait-base', 'wait-text']);
    assert.deepEqual(marksOf({ calm: true, heading: null }), []);
    assert.deepEqual(marksOf({ face: { position: 'relative' } }), ['wait-line', 'wait-text']);
    assert.deepEqual(marksOf({ face: { backgroundImage: 'url(x)' } }), ['wait-base', 'wait-text']);
    assert.deepEqual(marksOf({ face: { animationName: 'shine' } }), ['wait-base', 'wait-text']);
    assert.deepEqual(marksOf({}, ({ text }) => { text.computed = { position: 'absolute' }; }), ['wait-line'], 'it would be placed elsewhere');
    assert.deepEqual(marksOf({}, ({ text, buttons: [button] }) => {
        const inner = new FakeElement('span', { rect: [752, 302, 10, 10] });
        inner.computed = { position: 'absolute' };
        inner.parentNode = button;
        button.children = [inner];
        Object.defineProperty(button, 'computed', { get: () => ({ position: 'relative' }), configurable: true });
        assert.ok(text);
    }), ALL_MARKS, 'it is held by a box within the entry');
    assert.deepEqual(marksOf({ heading: [724, 20, 130, 20] }, ({ title }) => {
        title.children = [new FakeElement('button', { rect: [704, 350, 24, 20] })];
        title.children[0].parentNode = title;
    }), ALL_MARKS, 'what is above the heading is not in its way');
    assert.deepEqual(marksOf({}, (page) => { page.document.documentElement.clientWidth = 280; }), ['wait-line'], 'the rest is out of sight');
    const repeated = createWaitPage();
    const { getComputedStyle: readStyle } = repeated.window;
    repeated.window.getComputedStyle = (element, pseudo) => {
        const isLine = element === repeated.host && element.getAttribute('data-ynv-wait-line') !== null;
        return { ...readStyle(element, pseudo), ...(isLine && { backgroundImage: 'linear-gradient(red, red)', animationName: 'ynv-wait-line-a' }) };
    };
    repeated.touch();
    repeated.at(500).touch();
    assert.deepEqual(repeated.waitMarks(), ALL_MARKS, 'its own paint is not that of the page');
    assert.deepEqual(marksOf({}, ({ title }) => { title.children = [new FakeElement('button', { rect: [714, 350, 24, 24] })]; title.children[0].parentNode = title; }), ['wait-line'], 'something else is there');
    assert.deepEqual(marksOf({}, ({ window, host }) => {
        const { getComputedStyle } = window;
        window.getComputedStyle = (element, pseudo) => (element === host && pseudo ? { content: '"x"' } : getComputedStyle(element, pseudo));
    }), ['wait-line'], 'the page uses such a box itself');
});

test('it ends when the chat opens, the entry is replaced, the page turns, leaves or is hidden', () => {
    const cases = {
        open: (page) => page.set({ isOpen: true }),
        turned: (page) => { page.browser.resizeTo(400); page.wait2(); },
        wide: (page) => { page.browser.resizeTo(923); page.wait2(); },
        fullscreen: (page) => page.browser.setFullscreen(page.document),
        navigated: (page) => page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB'),
        hidden: (page) => { page.document.visibilityState = 'hidden'; page.browser.emitDocument('visibilitychange'); },
        late: (page) => page.at(2500).set({}),
        replaced(page) {
            const next = allowWrites(new FakeElement(page.host.tag, { rect: [702, 8, 395, 92] }));
            next.setAttribute('role', 'button');
            page.box.children = [next];
            next.parentNode = page.box;
            page.set({});
            page.next = next;
        }
    };
    for (const [name, change] of Object.entries(cases)) {
        const page = createWaitPage();
        page.wait2 = () => { while (page.browser.frames.size) page.browser.runFrame(); };
        page.touch();
        assert.deepEqual(page.waitMarks(), ALL_MARKS, name);
        change(page);
        page.wait2();
        assert.deepEqual(page.waitMarks(), [], name);
        assert.equal(page.host.getAttribute('style'), null, name);
        const { isShown, left } = page.tap()[0];
        assert.equal(isShown, false, name);
        if (!['open', 'late'].includes(name)) assert.equal(left, null, `${name}: nothing is kept`);
        if (page.next) assert.ok(!Object.keys(page.next.attributes).some((key) => /wait/.test(key)));
        if (name === 'open') page.set({ isOpen: false });
        if (name === 'turned') { page.browser.resizeTo(411); page.wait2(); }
        if (name === 'hidden') { page.document.visibilityState = 'visible'; page.browser.emitDocument('visibilitychange'); page.set({}); }
        assert.deepEqual(page.waitMarks(), [], `${name}: not shown again`);
    }
    // Replaced, but not measured yet: what was measured is that of another one.
    const early = createWaitPage();
    const next = allowWrites(new FakeElement(early.host.tag, { rect: [702, 8, 395, 92] }));
    next.setAttribute('role', 'button');
    early.box.children = [next];
    next.parentNode = early.box;
    early.touch();
    assert.deepEqual([early.tap()[0].left, early.told.getStatus()], [null, { shown: 0, contradicted: 0, notShown: {}, isStopped: false }]);
    const without = createWaitPage({ hosts: 2 });
    without.touch();
    assert.equal(without.tap()[0].left, null, 'no single entry, no estimate');
});

test('coming back to the page ends nothing, and another video does not take over a touch or a tap', () => {
    const page = createWaitPage();
    page.touch();
    page.browser.emitDocument('visibilitychange');
    assert.deepEqual(page.waitMarks(), ALL_MARKS, 'still visible');
    const next = (own) => {
        own.root.attributes['video-id'] = 'BBBBBBBBBBB';
        own.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    };
    page.at(500).tap();
    next(page);
    page.at(100).set({ isOpen: true });
    assert.equal(page.told.getStatus().contradicted, 0);
    const open = createWaitPage();
    open.set({ isOpen: true });
    open.touch();
    next(open);
    open.at(500).set({ isOpen: false });
    assert.deepEqual(open.waitMarks(), []);
    const status = open.told.getStatus();
    status.notShown.changed = 1;
    assert.ok(!('changed' in open.told.getStatus().notShown), 'only a copy is given away');
});

test('a chat that is closed in time is told for what is left, but not for a moment', () => {
    for (const [ms, expected] of [[900, '1600ms'], [2200, '300ms'], [2201, null]]) {
        const page = createWaitPage();
        page.set({ isOpen: true });
        page.touch();
        assert.deepEqual(page.waitMarks(), []);
        page.at(ms).set({ isOpen: false });
        assert.equal(page.read('time') || null, expected);
        if (expected) assert.equal(page.read('share'), String((2500 - ms) / 2500));
    }
    const page = createWaitPage();
    page.window.emit('resize'); // a measurement is on its way
    page.touch();
    assert.deepEqual(page.waitMarks(), []);
    page.at(16).set({});
    assert.equal(page.read('time'), '2484ms');
});

test('a tap that opens the chat well before the end stops it for this video, nothing else does', () => {
    const open = (page, after = 200) => page.at(after).set({ isOpen: true });
    const isStopped = (act) => {
        const page = createWaitPage();
        page.touch();
        act(page);
        page.set({ isOpen: false });
        page.at(5000).touch();
        assert.equal(page.told.getStatus().isStopped, page.waitMarks().length === 0);
        return page.told.getStatus().isStopped;
    };
    assert.equal(isStopped((page) => { page.at(500).tap(); open(page); }), true);
    assert.equal(isStopped((page) => {
        page.at(500).told.tapped('pointerdown', 'ENTRY_CARD', { pointerId: 1, isTouch: true });
        page.told.tapped('pointercancel', 'OTHER', { pointerId: 2 });
        page.told.tapped('click', 'ENTRY_CARD', { pointerId: 1 });
        open(page);
    }), true, 'the cancelled finger is another one');
    const press = (from, to) => (page) => {
        page.at(500).told.tapped('pointerdown', from, { pointerId: 1, isTouch: true });
        page.told.tapped('click', to, { pointerId: 1 });
        open(page);
    };
    const others = {
        'pressed elsewhere': press('OTHER', 'ENTRY_CARD'),
        'released elsewhere': press('ENTRY_CARD', 'OTHER'),
        'not told at that moment': (page) => { page.at(500).animation('animationend', `ynv-wait-line-${page.turn()}`); page.tap(); open(page); },
        'just before the end': (page) => { page.at(2400 - 59).tap(); open(page); },
        'pressed before, released after the end': (page) => { page.at(2450).tap(); open(page); },
        'did not open': (page) => { page.at(500).tap(); },
        'opened much later': (page) => { page.at(500).tap(); open(page, 3001); },
        'opened by itself': (page) => open(page.at(500)),
        'another target': (page) => { page.at(500).tap('ENTRY_NO_CONTROL'); open(page); },
        mouse: (page) => { page.at(500).tap('ENTRY_CARD', { isTouch: false }); open(page); },
        'another finger': (page) => { page.at(500).tap('ENTRY_CARD', { ids: [1, 2] }); open(page); },
        cancelled(page) {
            page.told.tapped('pointerdown', 'ENTRY_CARD', { pointerId: 1, isTouch: true });
            page.told.tapped('pointercancel', 'OTHER', { pointerId: 1 });
            page.told.tapped('click', 'ENTRY_CARD', { pointerId: 1 });
            open(page);
        },
        'something else in between': (page) => { page.at(500).tap(); page.told.tapped('pointerdown', 'OTHER', { pointerId: 2, isTouch: true }); open(page); }
    };
    for (const [name, act] of Object.entries(others)) assert.equal(isStopped(act), false, name);

    const page = createWaitPage();
    page.touch();
    page.at(500).tap();
    open(page);
    page.set({ isOpen: false });
    page.at(5000).touch();
    assert.equal(page.told.getStatus().contradicted, 1);
    assert.equal(page.tap()[0].left, 2500, 'still estimated for the diagnosis');
    page.root.attributes['video-id'] = 'BBBBBBBBBBB';
    page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
    page.set({});
    page.touch();
    assert.ok(page.waitMarks().length > 0, 'another video');
    assert.deepEqual([page.told.getStatus().isStopped, page.told.getStatus().contradicted], [false, 1], 'which is not stopped');
});

test('the record joins what was told, the time at the touch and at the click, and what came of it', () => {
    const page = createWaitPage();
    page.touch();
    const [down, up] = page.at(2470).tap();
    assert.deepEqual([down, up], [{ isShown: true, left: 30 }, { isShown: true, left: -30 }]);
    const log = createChatOpenLog();
    log.measured(0, { isClosed: true, frame: null, isIframeShown: false });
    log.tap(100, 'pointerdown', { on: 'ENTRY_CARD', at: null }, 1, { pointerId: 1, wait: down });
    log.tap(130, 'pointercancel', { on: 'OTHER', at: null }, 1, { pointerId: 2 });
    log.tap(160, 'click', { on: 'ENTRY_CARD', at: null }, 1, { pointerId: 1, wait: up });
    log.measured(300, { isClosed: false, frame: { height: 400, isCollapsed: false }, isIframeShown: true });
    const { columns, rows, counts } = log.describe(400);
    assert.equal(rows.length, 1, 'the cancelled finger is another one');
    assert.deepEqual([rows[0][8], rows[0][14], columns[14], columns.length], ['OPENED', ['SHOWN', 30, -30], 'wait', rows[0].length]);
    assert.deepEqual(counts, { ENTRY_CARD: 1 });
    log.measured(400, { isClosed: true, frame: null, isIframeShown: false });
    log.tap(500, 'pointerdown', { on: 'ENTRY_CARD', at: null }, 1, { pointerId: 1 });
    log.tap(530, 'pointercancel', { on: 'OTHER', at: null }, 1, { pointerId: 1 });
    assert.equal(log.describe(600).rows[1][8], 'CANCELLED');
    // A keyboard, for instance: a click without a touch before it.
    log.tap(700, 'click', { on: 'ENTRY_CARD', at: null }, 1, { wait: { isShown: true, left: 800 } });
    assert.deepEqual(log.describe(710).rows.at(-1)[14], ['SHOWN', null, 800]);

    const { diagnostics } = page;
    diagnostics.setEntryWait(page.told.getStatus);
    diagnostics.recordDetailsView(page.adapter.describeParts());
    assert.deepEqual(JSON.parse(diagnostics.exportCompact('summary')).details.wait, { shown: 1, contradicted: 0, notShown: {}, isStopped: false });
});

test('the styles of the waiting only paint, and show nothing without a running animation', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/entry-wait.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(source, /overflow|display|visibility|opacity|pointer-events|transform|zoom|scale|z-index|transition|infinite/);
    const css = source.replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})+\s*\}/g, '').replace(/@media[^{]*\{([\s\S]*?\})\s*\}/g, '$1');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
    assert.equal(rules.length, 8);
    for (const [selector, body] of rules) {
        assert.match(selector, /^:root:not\(:fullscreen\) \[data-ynv-wait-[a-z]+(="[a-z]+")?\](::after)?$/);
        // Sizes and places only for the own words, never for a box of the page.
        if (!selector.endsWith('::after')) assert.doesNotMatch(body, /(^|\s)(width|height|margin|padding|top|right|bottom|left|font|line-height|border|content)[\w-]*:/, selector);
    }
    assert.match(css, /color: transparent;/);
    assert.match(css, /background-size: 0 3px;/);
    for (const name of ['line-a', 'line-b', 'text-a', 'text-b']) assert.equal(source.split(`ynv-wait-${name}`).length, 3, name);
});

// --- a phone that is held sideways ---

const BARE = { description: 'rgba(0, 0, 0, 0)', face: {} };
const BOTH = ['landscape-card@description', 'landscape-card@yt-video-metadata-carousel-view-model'];

// The page puts the description at the left and the entry at the right, both within
// the details. rects: [top, left, width, height] of the two.
function createLandscapePage({
    screen = [924, 412], view = [857, 287], rects = [[716, 16, 406, 124], [716, 434, 406, 124]], inset = 12, ...options
} = {}) {
    const page = createWaitPage({ ...BARE, ...options });
    const { window, browser, document, description, host, box, title } = page;
    page.arrange = ([left, right], within = inset) => {
        const text = (rect) => [{ nodeType: 3, data: 'text', rect: [rect[0] + within, rect[1] + within, 150, 20] }];
        description.rect = left;
        description.childNodes = text(left);
        if (!host) return;
        box.rect = right;
        host.rect = right;
        host.childNodes = [...text(right), title];
        title.rect = [right[0] + 12, right[1] + 12, right[2] - 24, 20];
        title.childNodes[0].rect = [right[0] + 12, right[1] + 12, 130, 20];
        for (const other of host.children.filter((child) => child !== title)) other.rect = [right[0] + 60, right[1] + 48, 80, 24];
    };
    page.turnTo = (nextScreen, [width, height]) => {
        Object.assign(window.screen, { width: nextScreen[0], height: nextScreen[1] });
        document.clientHeight = height;
        browser.resizeTo(width);
        page.wait();
    };
    page.cards = () => page.marks().filter((mark) => !/wait|round/.test(mark));
    page.arrange(rects);
    page.turnTo(screen, view);
    return page;
}

test('sideways, the description and the entry beside it are a card each, and nothing else is written', () => {
    const page = createLandscapePage();
    assert.deepEqual(page.cards(), BOTH);
    assert.equal(page.last('landscapeCards'), 'APPLIED:confirmed');
    for (const element of [page.description, page.host]) assert.equal(element.getAttribute('style'), '--ynv-card-surface: rgb(240, 240, 240); --ynv-card-line: rgb(184, 184, 184);');
    for (const feature of ['titleText', 'detailsCard', 'descriptionToggle']) assert.match(page.last(feature), /wide-viewport$/);
    const writes = page.description.writes + page.host.writes;
    for (let round = 0; round < 5; round += 1) page.set({});
    // The page puts the entry below a description that is shown in full.
    page.arrange([[716, 16, 825, 164], [892, 16, 418, 92]]);
    page.set({});
    page.set({ isOpen: true });
    page.set({ isOpen: false });
    assert.deepEqual(page.cards(), BOTH);
    assert.equal(page.description.writes + page.host.writes, writes, 'quiet, however it is arranged');
    page.document.documentElement.computed = { backgroundColor: 'rgb(15, 15, 15)' };
    page.set({});
    assert.equal(page.host.style.getPropertyValue('--ynv-card-surface'), 'rgb(40, 40, 40)', 'follows the theme');
});

test('sideways, what the page paints as a card itself stays, each one by itself', () => {
    const own = { description: 'rgb(242, 242, 242)', descriptionRadius: '12px' };
    const face = { backgroundColor: 'rgb(242, 242, 242)', borderTopLeftRadius: '12px' };
    const both = createLandscapePage({ ...own, face });
    assert.deepEqual([both.cards(), both.last('landscapeCards')], [[], 'BLOCKED:already-card']);
    assert.deepEqual(createLandscapePage({ ...own }).cards(), [BOTH[1]]);
    assert.deepEqual(createLandscapePage({ face }).cards(), [BOTH[0]]);
    assert.deepEqual(createLandscapePage({ ...own, descriptionRadius: '0px', face }).cards(), [BOTH[0]], 'no round corner');
    assert.deepEqual(createLandscapePage({ face: { ...face, backgroundColor: 'rgb(255, 255, 255)' }, ...own }).cards(), [BOTH[1]], 'cannot be seen');
    assert.deepEqual(createLandscapePage({ hosts: 0, buttons: 0, heading: null }).cards(), [BOTH[0]], 'a video without an entry');
    assert.deepEqual(createLandscapePage({ chats: 2 }).cards(), [BOTH[0]], 'not surely the entry of the chat');
    const narrow = createLandscapePage({ inset: 3 });
    assert.deepEqual([narrow.cards(), narrow.last('landscapeCards')], [[], 'BLOCKED:no-room']);
    assert.deepEqual(createLandscapePage({ inset: 4 }).cards(), BOTH);
    const broken = createLandscapePage({ cardWorks: false });
    assert.match(broken.events.landscapeCards.join(), /RELEASED:not-effective/);
    assert.deepEqual(broken.cards(), []);
});

test('sideways, an arrangement that is not known is left alone, with its reason', () => {
    const left = [716, 16, 406, 124];
    for (const [right, isKnown] of [
        [[716, 430, 406, 124], true], [[716, 429, 406, 124], false], [[848, 16, 406, 92], true], [[847, 16, 406, 92], false],
        [[716, 300, 406, 124], false], [[500, 434, 406, 124], false]
    ]) {
        const page = createLandscapePage({ rects: [left, right] });
        page.touch();
        assert.deepEqual([page.cards(), page.waitMarks()], isKnown ? [BOTH, ALL_MARKS] : [[], []], right.join());
        if (!isKnown) assert.equal(page.last('landscapeCards'), 'BLOCKED:unknown-arrangement');
    }
    assert.deepEqual(createLandscapePage({ rects: [[716, 434, 406, 124], left] }).cards(), [], 'the other way round');
    assert.equal(createLandscapePage({ hosts: 2 }).last('landscapeCards'), 'BLOCKED:unknown-arrangement');
    const page = createLandscapePage();
    page.arrange([left, [716, 300, 406, 124]]);
    page.set({});
    assert.deepEqual(page.cards(), []);
    page.arrange([left, [716, 434, 406, 124]]);
    page.set({});
    assert.deepEqual(page.cards(), BOTH, 'again when it is known');
});

test('only a phone held sideways, with one column, outside of fullscreen', () => {
    const { clientViewport, column } = createLandscapePage().lifecycle.getCurrent().snapshot;
    assert.deepEqual(column.screen, { width: 924, height: 412 });
    const block = (view, screen, other) => landscapeCards.findLandscapeBlock({
        clientViewport: { ...clientViewport, width: view[0], height: view[1] },
        column: { ...column, screen: screen && { width: screen[0], height: screen[1] }, ...other }
    });
    for (const [view, screen, expected, other] of [
        [[857, 287], [924, 412], null], [[857, 239], [924, 412], null], [[640, 230], [640, 360], null], [[925, 300], [924, 412], null],
        [[926, 300], [924, 412], 'wider-than-screen'], [[960, 500], [960, 599], null], [[960, 500], [960, 600], 'large-screen'],
        [[1024, 700], [1024, 768], 'large-screen'], [[1366, 650], [1366, 768], 'large-screen'], [[857, 287], null, 'screen-unknown'],
        [[411, 757], [412, 915], 'not-landscape'], [[411, 300], [412, 915], 'not-landscape'], [[400, 401], [924, 412], 'not-landscape'],
        [[857, 287], [924, 412], 'not-single-column', { isSingle: false }]
    ]) assert.equal(block(view, screen, other), expected, `${view} ${screen}`);
    for (const [screen, view, reason] of [[[1280, 800], [1280, 680], 'large-screen'], [[960, 600], [960, 520], 'large-screen'], [[924, 412], [1000, 300], 'wider-than-screen']]) {
        const page = createLandscapePage({ screen, view });
        page.touch();
        assert.deepEqual([page.marks(), page.last('landscapeCards')], [[], `BLOCKED:${reason}`]);
        assert.equal(page.lifecycle.getCurrent().eligibility.entryWait.reason, reason);
    }
    const page = createLandscapePage();
    page.root.querySelector('#columns').append(new FakeElement('div', { id: 'secondary', rect: [300, 600, 100, 400] }));
    page.set({});
    assert.deepEqual([page.cards(), page.last('landscapeCards')], [[], 'RELEASED:not-single-column']);
    const full = createLandscapePage();
    full.browser.setFullscreen(full.document);
    full.wait();
    assert.deepEqual([full.marks(), full.last('landscapeCards')], [[], 'INACTIVE:fullscreen']);
});

test('turning the phone changes from one set of rules to the other, each time the same', () => {
    const page = createLandscapePage();
    const upright = [[560, 8, 395, 130], [702, 8, 395, 92]];
    const beside = [[716, 16, 406, 124], [716, 434, 406, 124]];
    const seen = [];
    for (let round = 0; round < 3; round += 1) {
        page.arrange(upright);
        page.turnTo([412, 915], [411, 757]);
        const { marks } = page;
        seen.push(marks().join());
        assert.ok(marks().includes('details-split@ytd-watch-metadata') && !marks().some((mark) => /landscape/.test(mark)));
        page.arrange(beside);
        page.turnTo([924, 412], [857, 287]);
        assert.deepEqual(page.cards(), BOTH);
        assert.equal(page.details.getAttribute('style'), null);
    }
    assert.equal(new Set(seen).size, 1);
    page.browser.navigate('https://www.youtube.com/');
    page.wait();
    assert.deepEqual([page.marks(), page.host.getAttribute('style'), page.description.getAttribute('style')], [[], null, null]);
});

test('sideways, the entry tells to wait in the same way, and only while it is closed and enabled', () => {
    const page = createLandscapePage();
    page.touch();
    assert.deepEqual(page.waitMarks(), ALL_MARKS);
    assert.deepEqual([page.read('time'), page.read('top'), page.read('right'), page.read('lift')], ['2500ms', '12px', '12px', '4px']);
    page.animation('animationend', `ynv-wait-line-${page.turn()}`);
    assert.deepEqual(page.waitMarks(), []);
    assert.deepEqual(page.cards(), BOTH);
    page.touch();
    page.turnTo([412, 915], [411, 757]);
    assert.deepEqual(page.waitMarks(), [], 'ends when the phone is turned');
    for (const options of [{ isOpen: true }, { isDisabled: true }, { isControl: false }, { buttons: 2 }, { chats: 2 }]) {
        const other = createLandscapePage(options);
        other.touch();
        assert.deepEqual(other.waitMarks(), [], JSON.stringify(options));
    }
    const calm = createLandscapePage({ calm: true });
    calm.touch();
    assert.deepEqual(calm.waitMarks(), ['wait-base', 'wait-text']);
    const wrong = createLandscapePage();
    wrong.touch();
    wrong.at(300).tap();
    wrong.set({ isOpen: true });
    assert.equal(wrong.told.getStatus().contradicted, 1);
    wrong.set({ isOpen: false });
    wrong.at(3000).touch();
    assert.deepEqual(wrong.waitMarks(), [], 'not told again for this video');
});

test('the inset is that of what is seen in the box, and is not asked for on an upright screen', () => {
    const page = createLandscapePage();
    const insetOf = (name) => page.lifecycle.getCurrent().snapshot.parts[name].inset;
    assert.equal(insetOf('description'), 12);
    const { description } = page;
    const row = new FakeElement('div', { rect: [728, 28, 380, 60] });
    const outside = { nodeType: 3, data: 'text', rect: [728, 28, 900, 20] };
    row.childNodes = [outside];
    description.append(row);
    description.childNodes = [row];
    page.set({});
    assert.ok(insetOf('description') < 0, 'text that leaves the box');
    row.computed = { overflowX: 'scroll', overflowY: 'hidden' };
    page.set({});
    assert.equal(insetOf('description'), 12, 'but not where it is cut off');
    const image = new FakeElement('img', { rect: [718, 28, 20, 20] });
    description.append(image);
    description.childNodes = [row, image];
    page.set({});
    assert.equal(insetOf('description'), 2, 'a picture counts too');
    description.childNodes = [];
    page.set({});
    assert.equal(insetOf('description'), null);
    page.turnTo([412, 915], [411, 757]);
    assert.equal(insetOf('chatEntry'), null);
});

const BESIDE = [[716, 16, 406, 124], [716, 434, 406, 124]];
const addChat = (page) => page.root.append(new page.chat.constructor('ytd-live-chat-frame'));

test('sideways, a painted surface goes when its room is lost, and comes back with it', () => {
    const page = createLandscapePage();
    for (let round = 0; round < 12; round += 1) {
        page.arrange(BESIDE, round % 2 ? 0 : 3.9);
        page.set({});
        assert.deepEqual(page.cards(), [], `round ${round}`);
        for (const element of [page.description, page.host]) assert.equal(element.getAttribute('style'), null);
        page.arrange(BESIDE, 4);
        page.set({});
        assert.deepEqual([page.cards(), page.last('landscapeCards')], [BOTH, 'APPLIED:confirmed'], `round ${round}`);
    }
    // Each one by itself, in both directions.
    const [first, second] = [page.description, page.host].map((element) => element.childNodes[0].rect);
    for (const [rect, left] of [[first, BOTH[1]], [second, BOTH[0]]]) {
        const [, start] = rect;
        rect[1] = start - 3;
        page.set({});
        assert.deepEqual(page.cards(), [left]);
        const writes = page.description.writes + page.host.writes;
        for (let round = 0; round < 5; round += 1) page.set({});
        assert.equal(page.description.writes + page.host.writes, writes, 'quiet with one of them');
        rect[1] = start;
        page.set({});
        assert.deepEqual(page.cards(), BOTH);
    }
});

test('sideways, the entry loses its card and its hint while there is another chat', () => {
    const page = createLandscapePage();
    page.touch();
    const other = addChat(page);
    page.set({});
    assert.deepEqual([page.cards(), page.waitMarks(), page.host.getAttribute('style')], [[BOTH[0]], [], null]);
    const writes = page.description.writes + page.host.writes;
    for (let round = 0; round < 5; round += 1) page.set({});
    assert.equal(page.description.writes + page.host.writes, writes, 'quiet');
    other.detach();
    page.set({});
    assert.deepEqual(page.cards(), BOTH);
    page.touch();
    assert.deepEqual(page.waitMarks(), ALL_MARKS);
});

test('sideways, its own paint is not that of the page, and a card of the page is not taken over', () => {
    const page = createLandscapePage();
    const { writes } = page.host;
    for (let round = 0; round < 5; round += 1) page.set({});
    assert.deepEqual([page.cards(), page.host.writes], [BOTH, writes]);
    // While it is not painted, the page gives the entry a card of its own.
    const other = addChat(page);
    page.set({});
    page.entry.face = { backgroundColor: 'rgb(242, 242, 242)', borderTopLeftRadius: '12px' };
    other.detach();
    page.set({});
    assert.deepEqual(page.cards(), [BOTH[0]]);
    // What was painted belongs to one element only.
    const { plan } = landscapeCards;
    const { snapshot } = page.lifecycle.getCurrent();
    const names = (applied) => plan(snapshot, applied).surfaces.map(({ name }) => name);
    const ground = JSON.stringify(snapshot.parts.description.behind);
    const applied = (nodeId) => ({ surfaces: [{ name: 'chatEntry', nodeId, ground }, { name: 'description', nodeId: snapshot.elements.description.nodeId, ground }] });
    assert.deepEqual(names(applied(snapshot.elements.chatEntry.nodeId)), ['description', 'chatEntry']);
    assert.deepEqual(names(applied('another')), ['description']);
});

test('beside means that both share some height, whichever of them is the higher one', () => {
    const [description] = BESIDE;
    for (const [entry, expected] of [
        [[839, 434, 406, 124], 'BESIDE'], [[839.5, 434, 406, 124], 'BESIDE'], [[840, 434, 406, 124], null], [[844, 434, 406, 124], null],
        [[847.9, 434, 406, 124], null], [[848, 434, 406, 124], 'BELOW'], [[593, 434, 406, 124], 'BESIDE'], [[592, 434, 406, 124], null],
        [[588, 434, 406, 124], null], [[750, 434, 406, 20], 'BESIDE'], [[700, 434, 406, 300], 'BESIDE']
    ]) {
        const elements = Object.fromEntries([['description', description], ['chatEntry', entry]].map(([name, [top, left, width, height]]) =>
            [name, { status: 'MEASURED', rect: { top, left, width, height } }]));
        assert.equal(landscapeCards.findArrangement({ elements }), expected, entry.join());
    }
    const page = createLandscapePage();
    for (let round = 0; round < 10; round += 1) {
        page.at(3000).touch();
        assert.deepEqual(page.waitMarks(), ALL_MARKS);
        page.arrange([description, [844, 434, 406, 124]]);
        page.set({});
        assert.deepEqual([page.marks(), page.last('landscapeCards')], [[], 'RELEASED:unknown-arrangement']);
        const writes = page.description.writes + page.host.writes;
        for (let again = 0; again < 3; again += 1) page.set({});
        assert.equal(page.description.writes + page.host.writes, writes, 'quiet');
        page.arrange([[716, 16, 825, 164], [892, 16, 418, 92]]); // shown in full
        page.set({});
        assert.deepEqual(page.cards(), BOTH);
        page.arrange(BESIDE);
        page.set({});
        assert.deepEqual(page.cards(), BOTH);
    }
});

// As it was measured on the device: a round, translucent face without a line, on a dark page.
const DARK = { ground: 'rgb(15, 15, 15)', fill: 'rgba(255, 255, 255, 0.1)' };
const LIGHT = { ground: 'rgb(255, 255, 255)', fill: 'rgba(0, 0, 0, 0.05)' };
function createFaintPage({ ground, fill }, more = {}) {
    const page = createLandscapePage({
        description: fill, descriptionRadius: '12px', descriptionFace: more, face: { backgroundColor: fill, borderTopLeftRadius: '12px', ...more }
    });
    page.document.documentElement.computed = { backgroundColor: ground };
    page.set({});
    return page;
}

test('sideways, a translucent face near the ground gets a solid one and a line, and keeps its corners', () => {
    for (const [theme, surface, line] of [[DARK, 'rgb(40, 40, 40)', 'rgb(82, 82, 82)'], [LIGHT, 'rgb(240, 240, 240)', 'rgb(184, 184, 184)']]) {
        const page = createFaintPage(theme);
        assert.deepEqual([page.cards(), page.last('landscapeCards')], [BOTH, 'APPLIED:confirmed']);
        assert.ok(!page.marks().some((mark) => /round/.test(mark)), 'the page has round corners already');
        for (const element of [page.description, page.host]) assert.equal(element.getAttribute('style'), `--ynv-card-surface: ${surface}; --ynv-card-line: ${line};`);
        const [ground, face, edge] = [theme.ground, surface, line].map((text) => colors.parseColor(text).slice(0, 3));
        assert.ok(colors.contrast(edge, ground) >= 1.9 && colors.contrast(edge, face) >= 1.7, 'the line is seen from both sides');
        const writes = page.description.writes + page.host.writes;
        for (let round = 0; round < 10; round += 1) page.set({});
        assert.equal(page.description.writes + page.host.writes, writes, 'quiet');
        for (let round = 0; round < 5; round += 1) {
            page.arrange(BESIDE, 0);
            page.set({});
            assert.deepEqual([page.marks(), page.host.getAttribute('style'), page.description.getAttribute('style')], [[], null, null]);
            page.arrange(BESIDE);
            page.set({});
            assert.deepEqual(page.cards(), BOTH);
        }
    }
    const page = createFaintPage(DARK);
    page.document.documentElement.computed = { backgroundColor: LIGHT.ground };
    page.set({});
    assert.equal(page.host.getAttribute('style'), '--ynv-card-surface: rgb(240, 240, 240); --ynv-card-line: rgb(184, 184, 184);', 'follows the theme');
});

test('sideways, corners are made round only where the page has none, and stay so', () => {
    const page = createLandscapePage({ description: DARK.fill, descriptionRadius: '8px', face: { backgroundColor: DARK.fill, borderTopLeftRadius: '7px' } });
    const round = () => page.marks().filter((mark) => /round/.test(mark));
    assert.deepEqual([page.cards(), round()], [BOTH, ['landscape-round@yt-video-metadata-carousel-view-model']]);
    const { writes } = page.host;
    for (let i = 0; i < 5; i += 1) page.set({});
    assert.deepEqual([round().length, page.host.writes], [1, writes]);
});

test('sideways, a face that is clear by a line, a shadow or its colour gets nothing', () => {
    for (const more of [{ borderTopWidth: '1px' }, { boxShadow: 'rgb(0, 0, 0) 0px 1px 2px 0px' }]) {
        const page = createFaintPage(DARK, more);
        assert.deepEqual([page.cards(), page.last('landscapeCards')], [[], 'BLOCKED:already-card'], JSON.stringify(more));
    }
    for (const [fill, isClear] of [
        ['rgb(39, 39, 39)', true], ['rgb(25, 25, 25)', false], ['rgba(255, 255, 255, 0.1)', false], ['rgba(255, 255, 255, 0.14)', false],
        ['rgba(255, 255, 255, 0.16)', true], ['rgba(255, 255, 255, 0.4)', true], ['rgba(0, 0, 0, 0)', false]
    ]) assert.deepEqual(createFaintPage({ ...DARK, fill }).cards(), isClear ? [] : BOTH, fill);
});

test('sideways, another theme is decided anew, by the face that the page has there', () => {
    const page = createFaintPage(LIGHT);
    const change = ({ ground, fill }) => {
        page.css.description = fill;
        page.entry.face = { backgroundColor: fill, borderTopLeftRadius: '12px' };
        page.document.documentElement.computed = { backgroundColor: ground };
        page.set({});
    };
    for (let round = 0; round < 6; round += 1) {
        change({ ...DARK, fill: 'rgb(60, 60, 60)' });
        assert.deepEqual([page.marks(), page.host.getAttribute('style')], [[], null], 'clear by itself');
        for (const [theme, surface] of [[LIGHT, 'rgb(240, 240, 240)'], [DARK, 'rgb(40, 40, 40)'], [LIGHT, 'rgb(240, 240, 240)']]) {
            change(theme);
            assert.deepEqual([page.cards(), page.host.style.getPropertyValue('--ynv-card-surface')], [BOTH, surface]);
        }
    }
});

test('sideways, the line is painted inside of the box, and never in another way of holding', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/watch-details.css'), 'utf8');
    const [, body] = /\[data-ynv-landscape-card="active"\] \{([^}]*)\}/.exec(css);
    assert.match(body, /box-shadow: inset 0 0 0 1px var\(--ynv-card-line\) !important;/);
    assert.doesNotMatch(body, /radius|outline/);
    const page = createFaintPage(DARK);
    page.arrange([[560, 8, 395, 130], [702, 8, 395, 92]]);
    page.turnTo([412, 915], [411, 757]);
    assert.ok(!page.marks().some((mark) => /landscape/.test(mark)));
    assert.deepEqual([page.host, page.description].map((element) => element.style.getPropertyValue('--ynv-card-line')), ['', '']);
});
