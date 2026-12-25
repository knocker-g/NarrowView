const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createDiagnostics } = require('../src/diagnostics.js');
const { LIMIT } = require('../src/compact-export.js');
const policy = require('../src/chat-fit-policy.js');
const { FakeElement } = require('./fixtures/fake-browser.js');
const { createChatPage } = require('./fixtures/chat-page.js');

const source = (name) => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const withCss = (values) => ({ setup: ({ css }) => Object.assign(css, values) });
const applied = (options) => {
    const context = createChatPage(options);
    context.wait();
    assert.ok(context.isApplied(), context.events.join(' '));
    return context;
};
const assertClean = ({ root, chat, columns, player, controller }, message) => {
    assert.deepEqual([chat, columns, player].map(({ attributes }) => attributes), [{}, {}, {}], message);
    assert.deepEqual(Object.keys(root.attributes), ['video-id'], message);
    assert.equal(controller.appliedCount(), 0, message);
};
const near = (actual, expected, tolerance, message) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual}, expected ${expected}`);
// The input is the last thing in the chat.
const assertAllVisible = (context, message) => {
    const { playerTop, chatBottom, height } = context.view();
    assert.ok(playerTop >= 0 && chatBottom <= height, `${message}: ${JSON.stringify(context.view())}`);
};
const KEYBOARD = { visual: 426.3 };

test('the fixture has the vertical layout that was measured on the device', () => {
    const { layout, view } = createChatPage({ connect: false });
    assert.equal(Math.round(layout().top.chat), 376);
    assert.ok(view().chatBottom > view().height + 200, 'the input is far below the visible part');
});

test('video, bar and the chat down to its input are visible at the top of the page', () => {
    const cases = {
        'with a bar': {}, 'without': { bar: 0 },
        'bar with margins': { barMargin: [10, 14] },
        'no space at all': { columnsPadding: 0, chatMargin: 0 },
        'short chat': { chatHeight: 200 },
        'negative margin already': { chatMargin: -6, barMargin: [0, 30] },
        'other phone': { width: 360, height: 640, screen: [360, 800], visual: 640, playerHeight: 202.5 }
    };
    for (const [name, css] of Object.entries(cases)) {
        const context = createChatPage(withCss(css));
        const before = context.gaps();
        context.settle();
        assert.equal(context.isApplied(), false, 'not before the layout has settled');
        context.wait();
        assert.equal(context.events.at(-1), 'APPLIED:confirmed', `${name}: ${context.events.join(' ')}`);
        assertAllVisible(context, name);
        near(context.view().below, 12, 1.5, `${name}: the rest of the height is used`);
        for (const gap of context.gaps().filter((value) => value !== null)) {
            assert.ok(gap >= -0.01 && gap < 1, `${name}: gap ${gap}, before ${before}`);
        }
        context.feature.destroy();
        assertClean(context, name);
        assert.deepEqual(context.gaps(), before, name);
    }
});

test('it is written once and then stays quiet, wherever the page is scrolled', () => {
    const context = applied();
    const { writes } = context.chat;
    const height = context.view().chatHeight;
    const measurements = context.measurements();
    for (const scrollY of [0, 40, 300, 900, 0]) {
        context.change({ scrollY }, 'resize');
        context.wait();
        assert.equal(context.view().chatHeight, height, String(scrollY));
    }
    assert.equal(context.chat.writes, writes);
    assert.equal(context.measurements() - measurements, 5, 'one measurement per event');
    assert.equal(context.feature.isFollowing(), false, 'scrolling is not listened to');
    const scrolled = applied(withCss({ scrollY: 250 }));
    assert.equal(scrolled.view().chatHeight, height, 'the same when it starts further down');
});

test('only space is taken away: a playlist, buttons and unknown boxes stay where they are', () => {
    const list = applied(withCss({ playlist: 67.5 }));
    const { top } = list.layout();
    assert.ok(top.playlist >= list.layout().playerBottom && top.bar >= top.playlist + 67.5 && top.chat >= top.bar + 52);
    assertAllVisible(list, 'folded playlist');
    // An empty box may draw something this cannot see.
    const spacer = applied(withCss({ spacer: 20 }));
    assert.ok(spacer.layout().top.bar >= spacer.layout().top.spacer + 20);
    assertAllVisible(spacer, 'spacer');
    // Too much above the chat: nothing is changed.
    const open = createChatPage(withCss({ playlist: 460 }));
    open.wait();
    assert.equal(open.events.at(-1), 'BLOCKED:insufficient-height');
    assert.equal(open.chat.writes + open.columns.writes, 0);
});

test('something outside of the boxes of the chat is never covered, and its space is reported', () => {
    const context = createChatPage({ setup: ({ root, columns }) => {
        const other = new FakeElement('div', { id: 'other', rect: [295, 0, 411, 10] });
        other.parentNode = root;
        root.children.splice(root.children.indexOf(columns), 0, other);
    } });
    context.wait();
    assert.ok(context.isApplied());
    assert.ok(context.layout().top.bar >= 305, 'the bar ends up below it');
    near(context.lifecycle.getCurrent().snapshot.chatStack.remaining, 295 - 287.4, 0.1, 'remaining');
    // Something next to the chat: only the height is changed.
    const beside = applied({ setup: ({ inner, container }) => {
        const wide = new FakeElement('div', { rect: [330, 0, 40, 200] });
        wide.parentNode = inner;
        inner.children.splice(inner.children.indexOf(container), 0, wide);
    } });
    assert.equal(beside.columns.writes, 0);
    assert.equal(Math.round(beside.layout().top.chat), 376);
    assertAllVisible(beside, 'beside');
});

test('keyboard: the bottom of the chat follows the visible bottom, and closing it restores the layout', () => {
    for (const bar of [52, 0]) {
        const context = applied(withCss({ bar }));
        const normal = context.view();
        for (let round = 0; round < 3; round += 1) {
            // The browser moves the focused input into view by itself.
            context.change({ ...KEYBOARD, scrollY: 215, offsetTop: 22 }, 'visual');
            context.settle();
            near(context.view().below, 12, 1.5, 'the input is right above the keyboard');
            assert.ok(context.feature.isFollowing());
            assert.equal(context.root.getAttribute('data-ynv-chat-follow'), 'active');
            // Scrolling back to the video by hand: the messages give way.
            const heights = [180, 150, 130].map((scrollY) => {
                context.change({ scrollY }, 'scroll');
                context.settle();
                near(context.view().below, 12, 1.5, `scrolled to ${scrollY}`);
                return context.view().chatHeight;
            });
            assert.ok(heights[0] > heights[1] && heights[1] > heights[2]);
            context.wait();
            assert.ok(context.isApplied());
            context.change({ visual: 709.3, offsetTop: 0, scrollY: 0 }, 'visual');
            context.wait();
            assert.deepEqual(context.view(), normal, `round ${round}`);
            assert.equal(context.feature.isFollowing(), false);
            assert.equal(context.root.getAttribute('data-ynv-chat-follow'), null);
        }
        assert.equal(context.events.filter((event) => event.startsWith('RELEASED')).length, 0);
    }
});

test('keyboard: the chat is never made smaller than its minimum', () => {
    const context = applied();
    context.change({ ...KEYBOARD, scrollY: 0 }, 'visual');
    context.wait();
    assert.equal(context.view().chatHeight, 180, 'no room at the top of the page');
    assert.ok(context.view().below < 0, 'a known limit: the page has to be scrolled a little');
});

// The numbers of the device: the browser has scrolled far down for the input.
const DEVICE = { playerHeight: 240, chatMargin: 4 };
const pair = (css = {}) => [false, true].map((connect) => {
    const context = createChatPage({ connect, ...withCss({ ...DEVICE, ...css }) });
    context.wait();
    return context;
});
const bothChange = (contexts, ...change) => contexts.map((context) => {
    context.change(...change);
    context.wait();
    return context.view();
});
const isInView = ({ chatBottom, height }) => chatBottom > 0 && chatBottom <= height;

test('keyboard: a chat that ends in view without the correction does so with it, wherever the page is', () => {
    for (const css of [{}, { bar: 0 }, { playlist: 67 }, { chatHeight: 400 }, { chatHeight: 150 }, { columnsPadding: 0, chatMargin: 0 }]) {
        const contexts = pair(css);
        let seen = 0;
        for (const offsetTop of [0, 24.8]) {
            for (const scrollY of [0, 100, 215.2, 400, 600, 705.5, 800, 920, 1100, 705.5, 215.2, 0]) {
                const message = JSON.stringify([css, scrollY, offsetTop]);
                const [off, on] = bothChange(contexts, { height: 426, ...KEYBOARD, scrollY, offsetTop }, 'visual');
                if (isInView(off)) {
                    seen += 1;
                    assert.ok(isInView(on), `${message}: ${on.chatBottom} instead of ${off.chatBottom}`);
                }
                // Not made longer than it was, and never moved further out of view.
                assert.ok(on.chatBottom <= Math.max(off.chatBottom, on.chatTop + 349) + 0.01, message);
                if (off.chatBottom <= 0) assert.ok(on.chatBottom >= off.chatBottom - 1, message);
                assert.ok(contexts[1].isApplied(), message);
            }
        }
        assert.ok(seen > 0);
    }
});

test('the positions measured on the device', () => {
    const contexts = pair();
    const at = (scrollY, offsetTop) => bothChange(contexts, { height: 426, ...KEYBOARD, scrollY, offsetTop }, 'visual')
        .map(({ chatBottom }) => Math.round(chatBottom * 10) / 10);
    assert.deepEqual(at(215.2, 22.1), [734.7, 413.7]);
    assert.deepEqual(at(705.5, 24.8), [241.7, 241.7]);
    // Not enough room above the keyboard: a known limit, and not reported as visible.
    assert.deepEqual(at(0, 0), [972, 528]);
});

test('keyboard: closing it far down leaves the chat in place, and scrolling to the top restores the layout', () => {
    for (const bar of [52, 0]) {
        const contexts = pair({ bar });
        const [, context] = contexts;
        const normal = context.view();
        for (let round = 0; round < 3; round += 1) {
            const deep = { scrollY: 640, offsetTop: 24.8 };
            const [, typing] = bothChange(contexts, { height: 426, ...KEYBOARD, ...deep }, 'visual');
            assert.ok(isInView(typing));
            const { writes } = context.chat;
            const [off, closed] = bothChange(contexts, { height: 757, visual: 709.3, offsetTop: 0 }, 'visual');
            assert.ok(isInView(closed) && closed.chatHeight === typing.chatHeight, JSON.stringify([off, closed]));
            assert.equal(context.chat.writes, writes, 'nothing moves');
            assert.ok(context.feature.isFollowing(), 'listens until the top is reached');
            // By hand back to the top: the messages give way, and there is no jump.
            let last = closed;
            for (let scrollY = 620; scrollY >= 0; scrollY -= 20) {
                context.change({ scrollY }, 'scroll');
                context.settle();
                const now = context.view();
                assert.ok(isInView(now), `${scrollY}: ${JSON.stringify(now)}`);
                assert.ok(now.chatHeight <= last.chatHeight && last.chatHeight - now.chatHeight <= 21, String(scrollY));
                last = now;
            }
            context.wait();
            assert.deepEqual(context.view(), normal, `round ${round}`);
            assert.equal(context.feature.isFollowing(), false);
            // From then on it is an ordinary page again: scrolling changes nothing.
            const quiet = context.chat.writes;
            bothChange(contexts, { scrollY: 800 }, 'resize');
            bothChange(contexts, { scrollY: 0 }, 'resize');
            assert.equal(context.chat.writes, quiet);
        }
        assert.ok(!context.events.some((event) => /RELEASED|STOPPED/.test(event)), context.events.join(' '));
        context.feature.destroy();
        assertClean(context);
    }
});

test('a correction that starts far down does not take the chat out of view, however far one scrolls', () => {
    const [off, context] = pair({ scrollY: 705.5 });
    near(context.view().chatBottom, off.view().chatBottom, 1, 'the chat ends where it did');
    const { chatHeight } = context.view();
    for (const scrollY of [900, 1500, 3000]) {
        context.change({ scrollY }, 'scroll');
        context.wait();
        assert.equal(context.view().chatHeight, chatHeight, 'it does not grow after the page');
    }
    context.change({ scrollY: 0 }, 'scroll');
    context.wait();
    assertAllVisible(context, 'top');
    near(context.view().below, 12, 1.5, 'top');
});

test('the input copy tells apart where the chat ends', () => {
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    const context = createChatPage({
        ...withCss(DEVICE), trace: true,
        onSample: (snapshot, isApplied, rule) =>
            diagnostics.recordChatSample(snapshot, isApplied, policy.isCovered(snapshot), rule)
    });
    context.wait();
    diagnostics.probe('chat-fit', { state: 'APPLIED', reason: 'confirmed' });
    const read = (scrollY, offsetTop) => {
        context.change({ height: 426, ...KEYBOARD, scrollY, offsetTop }, 'visual');
        context.wait();
        const { chatFit } = JSON.parse(diagnostics.exportCompact('input', { build: 'P3-1-0123456789' }));
        const row = chatFit.runs.at(-1);
        const at = (name) => row[chatFit.runColumns.indexOf(name)];
        assert.equal(row.length, chatFit.runColumns.length);
        assert.equal(at('bottomEdge'), chatFit.bottomEdge);
        return [at('rule'), chatFit.bottomEdge, Math.round(at('chatBottomGap')), Math.round(at('chatBottomFromTop'))];
    };
    assert.deepEqual(read(215.2, 22.1), ['follow', 'IN_VIEW', 13, 414]);
    assert.deepEqual(read(705.5, 24.8), ['limit', 'IN_VIEW', 185, 242]);
    assert.deepEqual(read(0, 0), ['minimum', 'BELOW_VIEW', -102, 528]);
    assert.deepEqual(read(1000, 0).slice(0, 2), ['limit', 'ABOVE_VIEW']);
});

test('a keyboard that is already open when the page is measured first', () => {
    const context = applied(withCss({ ...KEYBOARD, scrollY: 215, offsetTop: 22 }));
    near(context.view().below, 12, 1.5, 'follows');
    context.change({ visual: 709.3, offsetTop: 0, scrollY: 0 }, 'visual');
    context.wait();
    assertAllVisible(context, 'closed');
    near(context.view().below, 12, 1.5, 'closed');
});

test('browser controls that slide away change the height only a little, and not while scrolling', () => {
    const context = applied();
    const small = context.view().chatHeight;
    context.change({ visual: 757, scrollY: 60 }, 'visual');
    context.wait();
    near(context.view().chatHeight - small, 47.7, 1.5, 'the additional height is used');
    context.change({ visual: 709.3, scrollY: 60 }, 'visual');
    context.wait();
    assert.equal(context.view().chatHeight, small);
    assert.equal(context.feature.isFollowing(), false);
});

test('a page that is still too wide, and so shown smaller, gets the height it has afterwards', () => {
    const wide = { visualWidth: 435, visual: 709.3 * 435 / 411 };
    const context = applied(withCss(wide));
    const { chatHeight } = context.view();
    const { writes } = context.chat;
    context.change({ visualWidth: 411, visual: 709.3 }, 'visual');
    context.wait();
    near(context.view().chatHeight, chatHeight, 1, 'the right one from the start');
    assert.ok(context.chat.writes - writes <= 1);
});

test('a bar of the page at the bottom of the screen does not cover the input', () => {
    const run = (rect, position = 'fixed') => applied({ setup: ({ document }) => {
        const bar = new FakeElement('div', { rect });
        bar.parentNode = document.body;
        bar.computed = { position };
        document.topmost = bar;
    } }).view().below;
    near(run([661.3, 0, 411, 48]), 60, 1.5, 'bar');
    near(run([0, 0, 411, 757]), 12, 1.5, 'the backdrop of a dialog');
    near(run([661.3, 0, 200, 48]), 12, 1.5, 'a message in the corner');
    near(run([661.3, 0, 411, 48], 'static'), 12, 1.5, 'content');
});

test('zooming in with two fingers leaves everything as it is', () => {
    const context = applied();
    const { writes } = context.chat;
    context.change({ visualWidth: 205, visual: 354, offsetTop: 100 }, 'visual');
    context.wait();
    assert.equal(context.chat.writes, writes);
    assert.ok(context.isApplied());
    const zoomed = createChatPage(withCss({ visualWidth: 205, visual: 354 }));
    zoomed.wait();
    assert.equal(zoomed.events.at(-1), 'BLOCKED:zoomed');
});

test('rotation, SPA, fullscreen, pagehide and closing the chat restore the page exactly', () => {
    const cases = {
        rotation: (context) => context.change(context.LANDSCAPE),
        otherVideo: ({ browser, hrefOf }) => browser.navigate(hrefOf('BBBBBBBBBBB')),
        home: ({ browser }) => browser.navigate('https://www.youtube.com/'),
        fullscreen: ({ browser, document }) => browser.setFullscreen(document),
        pagehide: ({ window }) => window.emit('pagehide'),
        lifecycleDestroy: ({ lifecycle }) => lifecycle.destroy(),
        chatClosed: (context) => {
            context.chat.attributes.collapsed = '';
            context.change({ collapsed: true });
        }
    };
    for (const [name, leave] of Object.entries(cases)) {
        for (const isTyping of [false, true]) {
            const context = applied();
            if (isTyping) {
                context.change({ ...KEYBOARD, scrollY: 215 }, 'visual');
                context.settle();
            }
            leave(context);
            context.settle();
            delete context.chat.attributes.collapsed;
            assertClean(context, name);
            assert.equal(context.feature.isFollowing(), false, name);
        }
    }
});

test('it returns after rotation with an open keyboard, closing the chat, SPA and fullscreen', () => {
    const context = applied();
    const normal = context.view();
    context.change({ ...KEYBOARD, scrollY: 215 }, 'visual');
    context.settle();
    context.change({ ...context.LANDSCAPE, visual: 160 });
    context.wait();
    assertClean(context);
    context.change({ ...context.PORTRAIT, ...KEYBOARD, scrollY: 215 });
    context.wait();
    near(context.view().below, 12, 1.5, 'the keyboard is still open');
    context.change({ visual: 709.3, scrollY: 0 }, 'visual');
    context.wait();
    assert.deepEqual(context.view(), normal);
    for (let i = 0; i < 4; i += 1) {
        context.change({ collapsed: true });
        context.wait();
        assertClean(context, 'closed');
        context.change({ collapsed: false });
        context.wait();
        assert.deepEqual(context.view(), normal, `reopened ${i}`);
        context.browser.setFullscreen(context.document);
        context.wait();
        context.browser.setFullscreen(null);
        context.wait();
        assert.deepEqual(context.view(), normal, `fullscreen ${i}`);
    }
    context.browser.navigate(context.hrefOf('BBBBBBBBBBB'));
    context.wait();
    assertClean(context, 'old content');
    context.root.attributes['video-id'] = 'BBBBBBBBBBB';
    context.change({});
    context.wait();
    assert.deepEqual(context.view(), normal);
});

test('a bar that comes and goes, and a new frame inside, are followed', () => {
    const context = applied(withCss({ bar: 0 }));
    for (const bar of [52, 0, 52]) {
        context.change({ bar });
        context.wait();
        assert.ok(context.isApplied());
        assertAllVisible(context, `bar ${bar}`);
        near(context.view().below, 12, 1.5, `bar ${bar}`);
        context.gaps().filter((gap) => gap !== null).forEach((gap) => assert.ok(gap >= -0.01 && gap < 1, String(gap)));
    }
    context.iframe.detach();
    const next = new FakeElement('iframe', { id: 'chatframe' });
    Object.defineProperty(next, 'rect', { get: () => context.chat.rect });
    context.chat.append(next);
    context.browser.mutate(context.chat, { added: [next], removed: [context.iframe] });
    context.wait();
    assert.ok(context.isApplied());
    assertAllVisible(context, 'new frame');
});

test('a correction that does not work or does harm is withdrawn, and not tried again', () => {
    const cases = {
        'height-not-effective': { ruleWorks: false },
        'content-outside-chat': { iframeFollows: false }
    };
    for (const [reason, css] of Object.entries(cases)) {
        const context = createChatPage(withCss(css));
        context.wait();
        assertClean(context, reason);
        assert.ok(context.events.includes(`RELEASED:${reason}`), context.events.join(' '));
        assert.equal(context.events.at(-1), 'STOPPED:failed-here-before');
        const { writes } = context.chat;
        for (let i = 0; i < 4; i += 1) {
            context.change({ scrollY: i });
            context.wait();
        }
        assert.equal(context.chat.writes, writes, reason);
    }
    const covered = createChatPage({ setup: ({ document, details }) => { document.topmost = details; } });
    covered.wait();
    assert.ok(covered.events.includes('RELEASED:covered'));
    assertClean(covered);
    // The header of the page lies over everything and is no reason.
    const header = createChatPage({ setup: ({ document }) => { document.topmost = document.body; } });
    header.wait();
    assert.equal(header.events.at(-1), 'APPLIED:confirmed');
});

test('a margin without effect is not made larger and larger', () => {
    const context = applied(withCss({ liftWorks: false }));
    const margin = () => context.columns.style.getPropertyValue('--ynv-chat-margin');
    const first = margin();
    for (let i = 0; i < 6; i += 1) {
        context.change({ scrollY: i });
        context.wait();
    }
    assert.equal(margin(), first);
    assert.equal(first, '-24px');
});

test('pages it does not apply to are left alone', () => {
    const cases = {
        'not-portrait': ({ css }) => Object.assign(css, { width: 923, height: 411, screen: [915, 412], visual: 411 }),
        'wide-viewport': ({ css }) => Object.assign(css, { width: 820, height: 1180, screen: [820, 1180], visual: 1180 }),
        'chat-not-below-player': ({ css }) => Object.assign(css, { columnsPadding: -231.4, bar: 0, chatMargin: 0 }),
        'chat:COLLAPSED': ({ css }) => Object.assign(css, { collapsed: true }),
        'chat:HIDDEN': ({ chat }) => { chat.visible = false; },
        'capability:nativeChat:MISSING': ({ chat, container }) => {
            chat.tag = 'div';
            container.children = [];
        },
        'already-fits': ({ css }) => Object.assign(css, { columnsPadding: 0, chatMargin: 0, chatHeight: 357 }),
        'target-binding:MISMATCH': ({ root }) => { root.attributes['video-id'] = 'BBBBBBBBBBB'; }
    };
    for (const [reason, setup] of Object.entries(cases)) {
        const context = createChatPage({ setup });
        context.wait();
        assert.equal(context.events.at(-1), `BLOCKED:${reason}`);
        assert.equal(context.chat.writes + context.columns.writes + context.root.writes, 0, reason);
    }
    const off = createChatPage({ connect: false });
    off.wait();
    assert.equal(off.chat.writes, 0);
});

test('the input copy follows the correction, the keyboard and the return, within the limit', () => {
    const diagnostics = createDiagnostics({ now: () => 1, enabled: true });
    let context = null;
    context = createChatPage({
        trace: true,
        onStage: (stage, snapshot, verdict) =>
            diagnostics.recordChatStage(stage, snapshot, verdict, context.adapter.readChatSpacing()),
        onSample: (snapshot, isApplied, rule) =>
            diagnostics.recordChatSample(snapshot, isApplied, policy.isCovered(snapshot), rule)
    });
    context.wait();
    diagnostics.probe('chat-fit', { state: 'APPLIED', reason: 'confirmed' });
    for (let i = 0; i < 20; i += 1) {
        context.change({ ...KEYBOARD, scrollY: 215 - i }, 'visual');
        context.wait();
        context.change({ visual: 709.3, scrollY: 0 }, 'visual');
        context.wait();
    }
    const text = diagnostics.exportCompact('input', { build: 'P3-1-0123456789' });
    assert.ok(text.length <= LIMIT, String(text.length));
    assert.doesNotMatch(text, /AAAA|youtube\.com|other-extension/);
    const { chatFit } = JSON.parse(text);
    assert.equal(chatFit.correction.state, 'APPLIED');
    const at = (row, name) => row[chatFit.runColumns.indexOf(name)];
    const value = ({ values }, name) => values[chatFit.valueColumns.indexOf(name)];
    assert.deepEqual([value(chatFit.stages.before, 'chatHeight'), value(chatFit.stages.before, 'gapBelowPlayer')], [596, 24]);
    assert.equal(chatFit.stages.after.verdict, 'OK');
    near(value(chatFit.stages.after, 'chatBottomGap'), 12, 1.5, 'after');
    assert.equal(chatFit.stages.withdrawn, 'NOT_OBSERVED');
    assert.ok(chatFit.stages.before.spacing.some(([label]) => label === 'ytd-live-chat-frame#chat'));
    const last = chatFit.runs.at(-1);
    assert.deepEqual([at(last, 'covered'), at(last, 'applied')], [0, 1]);
    assert.ok(chatFit.runs.some((row) => at(row, 'covered') === 1));
    assert.ok(chatFit.runsDropped > 0);
});

// --- typing: the video stays in view ---

// The numbers of the device: player 56 to 296, bar 48, chat from 344, 400 high.
const PHONE = { canHold: true, playerHeight: 240, bar: 48, chatMargin: 4, visual: 757.3 };
const phone = (css = {}) => applied(withCss({ ...PHONE, ...css }));
const asSeen = (context) => Object.fromEntries(Object.entries({ ...context.view(), shift: 0 })
    .map(([name, value]) => [name, value && Math.round(value * 10) / 10]));
// A browser that adjusts by whole pixels leaves less than one.
const assertSame = (seen, expected, message) => {
    for (const [name, value] of Object.entries(expected)) near(seen[name], value, 0.6, `${message} ${name}`);
};
const assertTogether = (context, message) => {
    const { playerTop, playerBottom, barTop, chatTop, below } = context.view();
    const text = `${message}: ${JSON.stringify(context.view())}`;
    near(playerTop, 56, 0.6, text);
    assert.ok(playerBottom > 56 && playerBottom <= (barTop ?? chatTop) + 0.01, text);
    if (barTop !== null) assert.ok(chatTop >= barTop + context.css.bar - 0.01, text);
    assert.ok(below >= 0 && below < 14.5, text);
};

test('typing: the browser scrolls for the input, and the whole video, the bar and the input stay in view', () => {
    const before = phone({ canHold: false });
    before.openKeyboard();
    before.wait();
    near(before.view().playerBottom, 13.7, 0.1, 'as on the device: the video is gone');
    near(before.view().chatBottom, 413.7, 1, 'as on the device');

    const context = phone();
    const normal = context.view();
    assert.deepEqual([normal.playerBottom, normal.chatTop, normal.chatBottom].map(Math.round), [296, 344, 745]);
    for (const [index, seen] of context.openKeyboard().entries()) near(seen.playerTop, 56, 0.6, `step ${index}`);
    assertTogether(context, 'while it settles');
    context.wait();
    assertTogether(context, 'typing');
    const typing = context.view();
    assert.ok(typing.chatHeight >= 180 && typing.scale > 0.5 && typing.scale < 0.55, JSON.stringify(typing));
    near(typing.playerBottom - typing.playerTop, 240 * typing.scale, 0.01, 'the whole picture');
    assert.equal(context.css.scrollY, 282.3, 'the page itself has not been scrolled back');
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
    context.closeKeyboard();
    const closed = context.view();
    near(context.css.scrollY, 0, 0.5, 'where it was before the input');
    near(closed.playerTop, 56, 0.5, 'as before');
    near(closed.playerBottom, 296, 0.5, 'as before');
    assert.deepEqual([closed.chatHeight, closed.scale, closed.shift], [normal.chatHeight, 1, 0]);
    near(closed.chatBottom, normal.chatBottom, 0.6, 'as before');
});

test('typing: three times in a row, with a bar and without, is quiet and restores everything', () => {
    for (const css of [{}, { bar: 0 }, { playerHeight: 231.4, bar: 52 }]) {
        const context = phone(css);
        const normal = asSeen(context);
        for (let round = 0; round < 3; round += 1) {
            context.openKeyboard();
            context.wait();
            assertTogether(context, `round ${round}`);
            const { writes } = context.root;
            for (let i = 0; i < 4; i += 1) {
                context.change({}, 'visual');
                context.wait();
            }
            assert.equal(context.root.writes, writes, 'quiet');
            context.closeKeyboard();
            assertSame(asSeen(context), normal, `closed ${round}`);
        }
        context.wait();
        assertSame(asSeen(context), normal);
        assert.equal(context.root.getAttribute('data-ynv-chat-hold'), null);
        assert.equal(context.feature.isFollowing(), false);
        assert.ok(!context.events.some((event) => /RELEASED|STOPPED/.test(event)), context.events.join(' '));
        context.feature.destroy();
        assertClean(context);
    }
});

test('typing: the user scrolls as usual, also back and forth', () => {
    const context = phone();
    context.openKeyboard();
    context.wait();
    const { playerTop } = context.view();
    context.scrollTo(382.3);
    context.wait();
    near(context.view().playerTop, playerTop - 100, 0.01, 'down');
    context.scrollTo(282.3);
    near(context.view().playerTop, playerTop, 0.01, 'and back');
    context.scrollTo(200);
    near(context.view().playerTop, 56, 0.01, 'there is nothing above the top');
    context.scrollTo(260);
    near(context.view().playerTop, -4, 0.01, 'down again moves it at once');
});

test('scrolling by the user is told from that of the browser', () => {
    const during = phone();
    during.openKeyboard([66.3, 177.5]);
    during.scrollTo(300, 'touchmove');
    near(during.view().playerTop, 56 - 122.5, 0.01, 'a finger on the page');
    during.wait();
    near(during.view().playerTop, 56 - 122.5, 0.01, 'and it stays');

    // The input was in view already, and nothing was scrolled for it.
    const late = phone();
    late.openKeyboard([]);
    late.wait();
    assertTogether(late, 'without scrolling');
    late.pass(1500);
    late.scrollTo(80);
    near(late.view().playerTop, -24, 0.01, 'much later');
    late.scrollTo(0);
    late.wait();
    assertTogether(late, 'back');
    const listeners = late.browser.listenerCount();
    late.closeKeyboard();
    assert.ok(late.browser.listenerCount() <= listeners);

    // It starts a little late, as after a slow keyboard animation.
    const slow = phone();
    slow.openKeyboard([]);
    slow.wait();
    slow.pass(600);
    slow.scrollTo(282.3);
    slow.wait();
    assertTogether(slow, 'slow');
});

test('typing further down the page: what the user was looking at stays, and the input is in view', () => {
    const context = phone();
    context.scrollTo(150);
    const before = context.view();
    context.openKeyboard();
    context.wait();
    near(context.view().playerTop, before.playerTop, 0.6, 'not moved');
    assert.ok(isInView(context.view()), JSON.stringify(context.view()));
    context.closeKeyboard();
    near(context.view().playerTop, before.playerTop, 0.6, 'closed');
    assert.equal(context.view().scale, 1);
    // With the position of the earlier regression, once by the user, once by the browser.
    for (const isUser of [true, false]) {
        const deep = phone({ chatHeight: 596 });
        if (isUser) deep.scrollTo(705.5);
        deep.openKeyboard(isUser ? [] : [705.5], 24.8);
        deep.wait();
        assert.ok(isInView(deep.view()), `${isUser}: ${JSON.stringify(deep.view())}`);
        deep.closeKeyboard();
        assert.ok(deep.view().chatBottom > 0, JSON.stringify(deep.view()));
        deep.scrollTo(0);
        deep.wait();
        assertAllVisible(deep, 'top');
    }
});

test('without room for a picture of use the input comes first, and the player keeps its size', () => {
    const context = phone({ playlist: 150 });
    context.openKeyboard();
    context.wait();
    assert.equal(context.view().scale, 1);
    assert.ok(isInView(context.view()), JSON.stringify(context.view()));
    assert.ok(context.view().chatHeight >= 180);
    // A folded playlist leaves enough for a smaller one, or none: never an overlap.
    const folded = phone({ playlist: 30 });
    folded.openKeyboard();
    folded.wait();
    assertTogether(folded, 'folded');
    context.closeKeyboard();
    near(context.view().playerTop, 56, 0.6, 'the video is back once there is room');
    // Not when the user has scrolled meanwhile.
    const own = phone({ playlist: 150 });
    own.openKeyboard();
    own.wait();
    own.scrollTo(own.css.scrollY + 40);
    const { scrollY } = own.css;
    own.closeKeyboard();
    assert.equal(own.css.scrollY, scrollY, 'left where the user went');
    near(own.view().playerTop, 56 - scrollY, 0.01, 'and shown there');
});

test('a player that cannot be made smaller is left alone until the keyboard opens again', () => {
    const context = phone({ scaleWorks: false });
    context.openKeyboard();
    context.wait();
    assert.equal(context.player.getAttribute('data-ynv-chat-shrink'), null);
    assert.ok(isInView(context.view()), JSON.stringify(context.view()));
    const { writes } = context.player;
    for (let i = 0; i < 4; i += 1) {
        context.change({}, 'visual');
        context.wait();
    }
    assert.equal(context.player.writes, writes, 'not tried over and over');
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
});

test('a keyboard that closes slowly does not end the correction on the way', () => {
    const context = phone({ playlist: 60 });
    const normal = asSeen(context);
    context.openKeyboard();
    context.wait();
    for (const visual of [480, 540, 580, 600, 660, 720]) {
        context.change({ height: 757, visual }, 'visual');
        context.settle();
        assert.ok(context.isApplied(), String(visual));
        if (visual >= 580) assert.equal(context.view().scale, 1, 'smaller only while typing');
        assert.ok(context.view().below > -30, `${visual}: ${JSON.stringify(context.view())}`);
    }
    context.closeKeyboard();
    assertSame(asSeen(context), normal);
    assert.ok(!context.events.some((event) => /RELEASED|STOPPED/.test(event)), context.events.join(' '));
});

test('typing: smaller player and moved chat are written together, in one frame each way', () => {
    const context = phone();
    const normal = asSeen(context);
    context.focusOn(context.iframe);
    context.change({ height: 426, visual: 426.3 }, 'visual');
    context.browser.runFrame();
    assertTogether(context, 'the first frame');
    context.settle();
    context.scrollTo(100);
    const [first] = context.browser.timers.keys();
    context.scrollTo(200);
    const [second] = context.browser.timers.keys();
    assert.notEqual(second, first, 'the end of the scrolling is waited for');
    context.wait();
    context.change({ height: 757, visual: 757.3 }, 'visual');
    context.browser.runFrame();
    assertSame(asSeen(context), normal, 'the first frame after closing');
});

test('typing: other content below the player, or a page that moves itself, keep the player as it is', () => {
    const other = applied({ setup: ({ css, root, columns }) => {
        Object.assign(css, PHONE);
        const box = new FakeElement('div', { id: 'other' });
        Object.defineProperty(box, 'rect', { get: () => {
            const { top } = root.getBoundingClientRect();
            return [top + 240, 0, 411, 10];
        } });
        box.parentNode = root;
        root.children.splice(root.children.indexOf(columns), 0, box);
    } });
    other.openKeyboard();
    other.wait();
    assert.equal(other.player.writes, 0);
    assert.ok(isInView(other.view()), JSON.stringify(other.view()));

    for (const computed of [{ translate: '0px 30px' }, { animationName: 'theirs' }]) {
        const moving = applied({ setup({ css, root }) {
            Object.assign(css, PHONE);
            css.rootStyle = computed;
        } });
        moving.openKeyboard();
        moving.wait();
        assert.equal(moving.player.writes, 0);
        assert.equal(moving.root.getAttribute('data-ynv-chat-hold'), null);
        assert.ok(isInView(moving.view()));
        assert.equal(moving.lifecycle.getCurrent().snapshot.chatStack.shift, 0);
    }
});

test('leaving while typing, or with the page still moved down, restores everything', () => {
    const cases = {
        rotation: (context) => context.change(context.LANDSCAPE),
        otherVideo: ({ browser, hrefOf }) => browser.navigate(hrefOf('BBBBBBBBBBB')),
        fullscreen: ({ browser, document }) => browser.setFullscreen(document),
        pagehide: ({ window }) => window.emit('pagehide'),
        destroy: ({ feature }) => feature.destroy(),
        chatClosed: (context) => {
            context.chat.attributes.collapsed = '';
            context.change({ collapsed: true });
        }
    };
    for (const [name, leave] of Object.entries(cases)) {
        for (const isClosed of [false, true]) {
            const context = phone();
            const listeners = context.browser.listenerCount();
            context.openKeyboard();
            if (isClosed) {
                context.wait();
                context.closeKeyboard();
            }
            leave(context);
            context.settle();
            delete context.chat.attributes.collapsed;
            assertClean(context, name);
            assert.ok(context.browser.listenerCount() <= listeners, `${name}: listeners`);
        }
    }
    const taken = phone();
    taken.openKeyboard();
    taken.player.setAttribute('data-ynv-chat-shrink', 'theirs');
    taken.wait();
    assert.equal(taken.player.getAttribute('data-ynv-chat-shrink'), 'theirs', 'not fought over');
    assert.equal(taken.isApplied(), false);
});

// --- typing somewhere else ---

const isUntouched = ({ player, root, view }) => player.getAttribute('data-ynv-chat-shrink') === null &&
    root.getAttribute('data-ynv-chat-hold') === null && view().scale === 1 && view().shift === 0;

test('a keyboard for something else does not make the player smaller or hold the page', () => {
    const others = {
        body: ({ document }) => document.body,
        search: () => new FakeElement('input', { id: 'search' }),
        otherFrame: () => new FakeElement('iframe', { id: 'chatframe' }), // the same id, elsewhere
        nothing: () => null
    };
    for (const [name, find] of Object.entries(others)) {
        for (const bar of [48, 0]) {
            const context = phone({ bar });
            const normal = asSeen(context);
            context.openKeyboard([], 0, find(context));
            context.wait();
            assert.ok(isUntouched(context), name);
            assert.equal(context.view().chatHeight >= 180, true, 'the height of the chat is still corrected');
            context.scrollTo(150);
            context.wait();
            assert.ok(isUntouched(context), name);
            near(context.view().playerTop, -94, 0.01, `${name}: scrolling is left alone`);
            context.scrollTo(0);
            context.closeKeyboard();
            assert.deepEqual(asSeen(context), normal, name);
        }
    }
});

test('the focus of the chat may come after the keyboard, before or during the scrolling', () => {
    for (const steps of [[], [66.3]]) {
        const context = phone();
        context.openKeyboard(steps, 0, null);
        assert.ok(isUntouched(context));
        context.pass(200);
        context.focusOn(context.iframe);
        context.settle();
        assert.ok(context.view().scale < 1, 'without any other event');
        // What was scrolled before that is not known to belong to it.
        const { playerTop } = context.view();
        near(playerTop, 56 - (steps[0] ?? 0), 0.6, 'not moved');
        for (const y of [177.5, 282.3]) context.scrollTo(y);
        context.wait();
        near(context.view().playerTop, playerTop, 0.6, 'held from there');
        assert.ok(isInView(context.view()), JSON.stringify(context.view()));
    }
});

test('from the search box to the chat: scrolling from before is not taken back', () => {
    for (const { event, time } of [{ event: null, time: 1500 }, { event: 'touchmove', time: 100 }]) {
        const context = phone();
        context.openKeyboard([], 0, context.document.body);
        context.scrollTo(100, event);
        context.pass(time);
        context.focusOn(context.iframe);
        context.settle();
        near(context.view().playerTop, -44, 0.6, `${event}: not moved`);
        for (const y of [200, 300]) context.scrollTo(y);
        context.wait();
        near(context.view().playerTop, -44, 0.6, `${event}: held where the user had it`);
        assert.ok(isInView(context.view()), JSON.stringify(context.view()));
    }
});

test('from the chat to the search box, the evidence ends at once and later scrolling is free', () => {
    const context = phone();
    context.openKeyboard();
    context.focusOn(context.document.body);
    context.settle();
    assert.equal(context.view().scale, 1);
    const { playerTop } = context.view();
    context.scrollTo(382.3);
    context.wait();
    near(context.view().playerTop, playerTop - 100, 0.01, 'by the user');
    assert.ok(context.isApplied());
});

test('a replaced frame or another page does not inherit the focus', () => {
    const swap = phone();
    swap.openKeyboard([66.3]);
    const next = new FakeElement('iframe', { id: 'chatframe' });
    Object.defineProperty(next, 'rect', { get: () => swap.chat.rect });
    swap.iframe.detach();
    swap.chat.append(next);
    swap.document.activeElement = swap.document.body; // as when the focused frame is removed
    swap.browser.mutate(swap.chat, { added: [next], removed: [swap.iframe] });
    swap.wait();
    assert.equal(swap.view().scale, 1, 'no evidence for the new one');
    swap.focusOn(swap.iframe); // the old one, wherever it is now
    swap.wait();
    assert.equal(swap.view().scale, 1);
    const { playerTop } = swap.view();
    swap.focusOn(swap.document.body);
    swap.pass(1500);
    swap.focusOn(next);
    swap.settle();
    swap.scrollTo(swap.css.scrollY + 80);
    swap.wait();
    assert.ok(swap.view().scale < 1, 'its own does');
    near(swap.view().playerTop, playerTop, 0.6, 'and it is held from there');

    // Focused already when it is measured for the first time: still a new input.
    const quick = phone();
    quick.openKeyboard();
    quick.wait();
    quick.pass(1500);
    const own = new FakeElement('iframe', { id: 'chatframe' });
    Object.defineProperty(own, 'rect', { get: () => quick.chat.rect });
    quick.iframe.detach();
    quick.chat.append(own);
    quick.document.activeElement = own;
    quick.browser.mutate(quick.chat, { added: [own], removed: [quick.iframe] });
    quick.settle();
    quick.scrollTo(382.3);
    quick.wait();
    assertTogether(quick, 'the browser scrolled for the new one');

    // Another video, with the keyboard still open: what was before is forgotten.
    const spa = phone();
    spa.openKeyboard([100], 0, spa.document.body);
    spa.browser.navigate(spa.hrefOf('BBBBBBBBBBB'));
    spa.root.attributes['video-id'] = 'BBBBBBBBBBB';
    spa.change({});
    spa.wait();
    assert.ok(spa.isApplied());
    assert.ok(isUntouched(spa));
    spa.focusOn(spa.iframe);
    spa.settle();
    near(spa.view().playerTop, -44, 0.6, 'the scrolling belongs to the earlier page');
});

test('a player that did not become smaller is not tried again by a change of focus', () => {
    const context = phone({ scaleWorks: false });
    context.openKeyboard();
    context.wait();
    const { writes } = context.player;
    for (const element of [context.document.body, context.iframe]) {
        context.focusOn(element);
        context.wait();
    }
    assert.equal(context.player.writes, writes);
});

test('without a keyboard the focus asks for nothing', () => {
    const context = phone();
    const measurements = context.measurements();
    for (const element of [context.iframe, context.document.body]) {
        context.focusOn(element);
        context.wait();
    }
    assert.equal(context.measurements(), measurements);
    assert.ok(isUntouched(context));
    context.feature.destroy();
    assertClean(context);
    context.lifecycle.destroy();
    assert.equal(context.browser.listenerCount(), 0);
});

// --- the end of typing: the scrolling of the browser is given back ---

const MARKERS = ['hold', 'spacer', 'shrink'].map((name) => `data-ynv-chat-${name}`);
const outcomeOf = (options) => {
    const outcomes = [];
    const context = applied({ ...options, onSample: (snapshot, isApplied, values) => outcomes.push(values?.outcome) });
    return Object.assign(context, { outcome: () => outcomes.at(-1) });
};
const returning = (css = {}) => outcomeOf(withCss({ ...PHONE, ...css }));
// Nothing is left, and the page is shown where it really is.
const assertReleased = (context, message) => {
    for (const element of [context.root, context.player]) {
        for (const name of MARKERS) assert.equal(element.getAttribute(name), null, `${message}: ${name}`);
        assert.deepEqual([...element.style.values?.keys?.() ?? []], [], message);
    }
    near(context.view().playerTop, 56 - context.css.scrollY, 0.01, `${message}: seen where it is scrolled`);
};
const closeChat = (context) => {
    context.chat.attributes.collapsed = '';
    context.change({ collapsed: true });
    context.wait();
};
const openChat = (context) => {
    delete context.chat.attributes.collapsed;
    context.change({ collapsed: false });
    context.wait();
};

for (const rounds of [1, 3, 10]) {
    test(`closing the chat after typing ${rounds} times leaves the video where it is`, () => {
        for (const isEveryTime of [true, false]) {
            // Without room for both, the browser has to scroll every time.
            for (const css of [{}, { bar: 0 }, { playlist: 30 }, ...(isEveryTime ? [{ playlist: 150 }] : [])]) {
                const context = returning(css);
                const text = JSON.stringify({ isEveryTime, css });
                const normal = asSeen(context);
                for (let round = 0; round < rounds; round += 1) {
                    context.openKeyboard(isEveryTime || round === 0 ? undefined : []);
                    context.wait();
                    assert.ok(isInView(context.view()), `${text}: the input, ${JSON.stringify(context.view())}`);
                    context.closeKeyboard();
                    assert.equal(context.css.scrollY <= 0.5, true, `${text}: ${context.css.scrollY}`);
                    near(context.view().playerTop, 56, 0.5, `${text}: closed ${round}`);
                    near(context.view().chatBottom, normal.chatBottom, 0.6, `${text}: the input`);
                    assertReleased(context, text);
                }
                const { playerBottom } = context.view();
                closeChat(context);
                near(context.view().playerBottom, playerBottom, 0.6, `${text}: bottom of the player`);
                near(context.view().playerBottom, 296, 0.6, text);
            }
        }
    });
}

test('it returns to where the input began, not to the top, and rounding does not add up', () => {
    for (const start of [150, 40.4]) {
        const context = returning();
        context.scrollTo(start);
        const before = asSeen(context);
        for (let round = 0; round < 10; round += 1) {
            context.openKeyboard();
            context.wait();
            context.closeKeyboard();
            near(context.css.scrollY, start, 0.51, `round ${round}`);
            near(context.view().playerTop, before.playerTop, 0.51, `round ${round}`);
            assert.equal(context.outcome(), 'returned');
        }
        closeChat(context);
        near(context.view().playerTop, before.playerTop, 0.51, 'closed');
    }
});

test('without scrolling there is nothing to give back', () => {
    const context = returning();
    context.openKeyboard([]);
    context.wait();
    context.closeKeyboard();
    assert.deepEqual([context.layouts.length, context.css.scrollY, context.outcome()], [0, 0, null]);
    assertReleased(context);
});

test('it is done within one task, once, and what is visible does not move in any step', () => {
    const context = returning();
    context.openKeyboard();
    context.wait();
    const steps = [];
    context.css.onLayout = (spacer, isAnchoring) => {
        const { scrollY } = context.css;
        steps.push([spacer, isAnchoring, scrollY]);
    };
    context.change({ height: 757, visual: 757.3, offsetTop: 0 }, 'visual');
    context.browser.runFrame();
    const [first, second, last] = steps.filter((step, index) => index === 0 || step.join() !== steps[index - 1].join());
    assert.deepEqual([first, second, last], [[282.3, false, 282.3], [282.3, true, 282.3], [0, true, 282.3]]);
    near(context.css.scrollY, 0, 0.5, 'in the first frame already');
    near(context.view().playerTop, 56, 0.5, 'in the first frame already');
    assertReleased(context);
    assert.equal(context.root.getAttribute('data-ynv-chat-follow'), null);
    const { length } = context.layouts;
    for (let i = 0; i < 4; i += 1) {
        context.change({ scrollY: 30 * i });
        context.wait();
    }
    assert.equal(context.layouts.length, length, 'once');
});

test('scrolling by the user while typing, up or down, is never given back', () => {
    const cases = {
        'down, during that of the browser': (context) => {
            context.openKeyboard([66.3, 177.5]);
            context.scrollTo(300, 'touchmove');
        },
        'up, during that of the browser': (context) => {
            context.openKeyboard([66.3, 177.5]);
            context.scrollTo(100, 'wheel');
        },
        'down, afterwards': (context) => {
            context.openKeyboard();
            context.wait();
            context.scrollTo(382.3, 'touchmove');
        },
        'up, afterwards': (context) => {
            context.openKeyboard();
            context.wait();
            context.scrollTo(182.3, 'touchmove');
        },
        'by nobody known': (context) => {
            context.openKeyboard();
            context.wait();
            context.scrollTo(322.3);
        },
        'there and back': (context) => {
            context.openKeyboard();
            context.wait();
            context.scrollTo(382.3, 'touchmove');
            context.scrollTo(282.3, 'touchmove');
        },
        'long after the focus': (context) => {
            context.openKeyboard([]);
            context.wait();
            context.pass(1500);
            context.scrollTo(120);
        },
        'further than the input': (context) => {
            context.openKeyboard([400, 800]);
        },
        'the other way': (context) => {
            context.scrollTo(400);
            context.openKeyboard([-200]);
        }
    };
    for (const [name, act] of Object.entries(cases)) {
        for (const isSettled of [true, false]) {
            const context = returning();
            act(context);
            if (isSettled) context.wait();
            const { scrollY } = context.css;
            context.closeKeyboard();
            assert.equal(context.css.scrollY, scrollY, name);
            assert.equal(context.layouts.length, 0, name);
            assertReleased(context, name);
            const { playerTop } = context.view();
            closeChat(context);
            near(context.view().playerTop, playerTop, 0.01, `${name}: nothing is left for later`);
        }
    }
});

test('a finger that does not scroll the page is no scrolling', () => {
    const context = returning();
    context.openKeyboard();
    context.wait();
    context.window.emit('touchmove');
    context.change({}, 'visual');
    context.wait();
    context.closeKeyboard();
    assert.equal(context.outcome(), 'returned');
    near(context.css.scrollY, 0, 0.5, 'returned');
});

test('scrolling before the focus is known belongs to nobody', () => {
    // At rest in the search box: only what comes after the focus is given back.
    const rested = returning();
    rested.openKeyboard([], 0, rested.document.body);
    rested.scrollTo(100, 'touchmove');
    rested.wait();
    rested.focusOn(rested.iframe);
    rested.settle();
    for (const y of [200, 300]) rested.scrollTo(y);
    rested.wait();
    rested.closeKeyboard();
    near(rested.css.scrollY, 100, 0.5, 'where the user had scrolled to');
    near(rested.view().playerTop, -44, 0.5, 'and where it was seen');
    // Still moving then: where it began is not known.
    const moving = returning();
    moving.openKeyboard([66.3], 0, null);
    moving.focusOn(moving.iframe);
    for (const y of [177.5, 282.3]) moving.scrollTo(y);
    moving.wait();
    moving.closeKeyboard();
    assert.deepEqual([moving.css.scrollY, moving.outcome(), moving.layouts.length], [282.3, 'not-certain', 0]);
    assertReleased(moving);
});

test('from the chat to the search box and back, or closing it from there', () => {
    const context = returning();
    context.openKeyboard();
    context.wait();
    context.focusOn(context.document.body);
    context.wait();
    context.focusOn(context.iframe);
    context.settle();
    context.scrollTo(300);
    context.wait();
    context.closeKeyboard();
    near(context.css.scrollY, 0, 0.5, 'both together');
    context.openKeyboard();
    context.wait();
    context.focusOn(context.document.body);
    context.wait();
    context.closeKeyboard();
    near(context.css.scrollY, 0, 0.5, 'closed from elsewhere');
    assertReleased(context);
});

test('another frame, page or orientation: nothing is given back, nothing is left', () => {
    const swapFrame = (context) => {
        const next = new FakeElement('iframe', { id: 'chatframe' });
        Object.defineProperty(next, 'rect', { get: () => context.chat.rect });
        context.iframe.detach();
        context.chat.append(next);
        context.document.activeElement = next;
        context.browser.mutate(context.chat, { added: [next], removed: [context.iframe] });
    };
    const leave = {
        frame: swapFrame,
        frameAtOnce: swapFrame,
        rotation: (context) => context.change({ ...context.LANDSCAPE }),
        spa: ({ browser, hrefOf }) => browser.navigate(hrefOf('BBBBBBBBBBB')),
        fullscreen: ({ browser, document }) => browser.setFullscreen(document),
        chat: closeChat
    };
    for (const [name, act] of Object.entries(leave)) {
        const context = returning();
        context.openKeyboard();
        context.wait();
        act(context);
        if (name !== 'frameAtOnce') context.wait();
        assert.equal(context.css.scrollY, 282.3, name);
        context.closeKeyboard(name === 'rotation' ? 411 : 757.3);
        assert.deepEqual([context.css.scrollY, context.layouts.length], [282.3, 0], name);
        assertReleased(context, name);
    }
});

test('after a return, rotation, fullscreen, another frame and closing the chat leave the page in place', () => {
    const context = returning();
    context.scrollTo(100);
    const normal = asSeen(context);
    context.openKeyboard();
    context.wait();
    context.closeKeyboard();
    const { PORTRAIT, LANDSCAPE, browser, document, css } = context;
    const check = (message, tolerance = 0.5) => {
        near(css.scrollY, 100, tolerance, message);
        near(context.view().playerTop, normal.playerTop, tolerance, message);
        near(context.view().playerBottom, normal.playerBottom, tolerance, message);
    };
    context.change(LANDSCAPE);
    context.wait();
    check('landscape');
    context.change({ ...PORTRAIT, visual: 757.3 });
    context.wait();
    check('portrait');
    browser.setFullscreen(document);
    context.wait();
    browser.setFullscreen(null);
    context.wait();
    check('fullscreen and back');
    closeChat(context);
    check('chat closed');
    openChat(context);
    check('chat open');
    near(context.view().chatBottom, normal.chatBottom, 0.6, 'the input');
    browser.navigate(context.hrefOf('BBBBBBBBBBB'));
    context.wait();
    check('another video');
    context.root.attributes['video-id'] = 'BBBBBBBBBBB';
    context.change({});
    context.wait();
    context.openKeyboard();
    context.wait();
    context.closeKeyboard();
    check('typing there', 1); // rounding is made up for only on the same page
});

test('a browser that does not keep the page in place, or not as it should: tried once, all removed', () => {
    const cases = {
        none: ['not-anchored', 282.3, 282.3], late: ['not-anchored', 282.3, 0.3], half: ['wrong-distance', 141.15, 141.15],
        twice: ['wrong-distance', 0, 0]
    };
    for (const [anchoring, [reason, , later]] of Object.entries(cases)) {
        // From further down, so that twice as far is possible.
        const start = anchoring === 'twice' ? 300 : 0;
        const context = returning({ anchoring });
        if (start) context.scrollTo(start);
        context.openKeyboard();
        context.wait();
        context.closeKeyboard();
        const expected = start ? start - 282.3 : later;
        near(context.css.scrollY, expected, 0.5, anchoring);
        assert.equal(context.outcome(), reason, anchoring);
        assertReleased(context, anchoring);
        assert.ok(context.isApplied(), 'the height of the chat is still corrected');
        // From then on as in a browser that cannot do it: the input comes first.
        const { length } = context.layouts;
        for (let round = 0; round < 3; round += 1) {
            const { scrollY } = context.css;
            context.openKeyboard([100]);
            context.wait();
            assert.ok(isInView(context.view()), `${anchoring}: ${JSON.stringify(context.view())}`);
            assert.ok(isUntouched(context), anchoring);
            context.closeKeyboard();
            assert.equal(context.css.scrollY, scrollY + 100, 'not corrected again');
        }
        assert.equal(context.layouts.length, length, anchoring);
        // Another page starts anew.
        context.css.anchoring = 'whole';
        context.browser.navigate(context.hrefOf('BBBBBBBBBBB'));
        context.root.attributes['video-id'] = 'BBBBBBBBBBB';
        context.change({ scrollY: 0 });
        context.wait();
        context.openKeyboard();
        context.wait();
        assertTogether(context, 'the next page');
        context.closeKeyboard();
        near(context.css.scrollY, 0, 0.5, 'the next page');
    }
});

test('an error, a navigation or a removed chat in any step: all removed', () => {
    const interrupt = {
        error: () => { throw new Error('layout'); },
        navigation: ({ window, hrefOf }) => { window.location.href = hrefOf('BBBBBBBBBBB'); },
        // The page takes the marker away, or uses it itself.
        conflict: ({ root }) => root.setAttribute('data-ynv-chat-spacer', 'theirs')
    };
    for (const [name, act] of Object.entries(interrupt)) {
        for (const step of [1, 2, 3]) {
            const context = returning();
            context.openKeyboard();
            context.wait();
            let done = false;
            let state = 0;
            let last = '';
            context.css.onLayout = (spacer, isAnchoring) => {
                const next = `${spacer}${isAnchoring}`;
                if (next !== last) state += 1;
                last = next;
                if (done || state !== step) return;
                done = true;
                act(context);
            };
            context.change({ height: 757, visual: 757.3, offsetTop: 0 }, 'visual');
            context.browser.runFrame(); // nothing is left to a later measurement
            assert.ok(done, `${name} ${step}`);
            for (const marker of MARKERS) {
                const left = name === 'conflict' && marker === 'data-ynv-chat-spacer' ? 'theirs' : null;
                assert.equal(context.root.getAttribute(marker), left, `${name} ${step}: ${marker}`);
            }
            assert.ok(context.css.scrollY === 282.3 || context.css.scrollY <= 0.5, `${name} ${step}: ${context.css.scrollY}`);
            const { length } = context.layouts;
            const { scrollY } = context.css;
            for (let i = 0; i < 3; i += 1) {
                context.change({});
                context.wait();
            }
            assert.equal(context.css.scrollY, scrollY, `${name} ${step}: not tried again`);
            if (name !== 'conflict') assert.equal(context.layouts.length, length, `${name} ${step}`);
        }
    }
});

test('when what is visible moves in between, it stops there and the page keeps its scroll position', () => {
    for (const step of [1, 2]) {
        const context = returning();
        context.openKeyboard();
        context.wait();
        const seen = [];
        context.css.onLayout = (spacer, isAnchoring) => {
            const next = `${spacer}/${isAnchoring}`;
            if (seen.at(-1) !== next) seen.push(next);
            if (seen.length === step) context.css.barMargin = [30, 0];
        };
        context.change({ height: 757, visual: 757.3, offsetTop: 0 }, 'visual');
        context.browser.runFrame();
        assert.deepEqual([context.css.scrollY, context.outcome()], [282.3, 'moved'], String(step));
        assert.deepEqual(seen, [['282.3/false', '0/false'], ['282.3/false', '282.3/true', '0/false']][step - 1]);
        assertReleased(context, String(step));
    }
});

test('what is in doubt stays so when the typing goes on', () => {
    const context = returning();
    context.openKeyboard();
    context.wait();
    context.scrollTo(320, 'touchmove');
    context.wait();
    context.focusOn(context.document.body);
    context.wait();
    context.focusOn(context.iframe);
    context.settle();
    context.scrollTo(400);
    context.wait();
    context.closeKeyboard();
    assert.deepEqual([context.css.scrollY, context.layouts.length], [400, 0]);

    // A finger on the page while the browser scrolls: whose it was cannot be told.
    const finger = returning();
    finger.openKeyboard([66.3, 177.5]);
    finger.window.emit('touchmove');
    finger.change({}, 'visual');
    const listeners = finger.window.listenerCount;
    finger.wait();
    assert.equal(finger.window.listenerCount, listeners, 'listened to until the keyboard closes');
    finger.focusOn(finger.document.body);
    finger.wait();
    finger.focusOn(finger.iframe);
    finger.settle();
    finger.scrollTo(250);
    finger.wait();
    finger.closeKeyboard();
    assert.deepEqual([finger.css.scrollY, finger.layouts.length], [250, 0]);
    assert.ok(finger.window.listenerCount < listeners);

    // The keyboard was there first: where the page had been is not known.
    const first = returning({ visual: 426.3 });
    first.focusOn(first.iframe);
    first.settle();
    for (const y of [100, 200]) first.scrollTo(y);
    first.wait();
    first.closeKeyboard();
    assert.deepEqual([first.css.scrollY, first.layouts.length], [200, 0]);
    assertReleased(first);
});

// --- turning back while the browser scrolls ---

const refocus = (context) => {
    context.focusOn(context.document.body);
    context.wait();
    context.focusOn(context.iframe);
    context.settle();
};
const assertKept = (context, scrollY, message) => {
    context.closeKeyboard();
    assert.equal(context.css.scrollY, scrollY, message);
    assert.equal(context.layouts.length, 0, `${message}: not even tried`);
    assert.equal(context.outcome(), scrollY > 1 ? 'not-certain' : null, message);
    assertReleased(context, message);
};

test('scrolling that turns back is not known to be the browser\'s, and stays', () => {
    const cases = {
        'back': [66.3, 282.3, 182.3],
        'back and on again': [66.3, 282.3, 181.3, 282.3],
        'back and further': [66.3, 282.3, 200, 320],
        'little by little': [66.3, 282.3, 281.7, 281.1, 280.5],
        'little by little, and on again': [282.3, 281.7, 281.1, 282.3],
        'just more than a pixel': [282.3, 281.2],
        'to the start': [66.3, 282.3, 0]
    };
    for (const [name, steps] of Object.entries(cases)) {
        for (const isSettled of [true, false]) {
            const context = returning();
            context.openKeyboard(steps);
            if (isSettled) context.wait();
            assertKept(context, steps.at(-1), name);
            // The next input is a new one.
            const start = context.css.scrollY;
            context.openKeyboard([20, 100]);
            context.wait();
            context.closeKeyboard();
            near(context.css.scrollY, start, 0.5, `${name}: the next input`);
            near(context.view().playerTop, 56 - start, 0.5, `${name}: the next input`);
            assert.equal(context.outcome(), 'returned', name);
            assertReleased(context, name);
        }
    }
});

test('a pixel to and fro is rounding', () => {
    for (const steps of [[66.3, 282.3, 281.3], [66.3, 128.3, 127.3], [66.3, 65.9, 282.3, 281.5, 282.1, 281.4, 282.3]]) {
        const context = returning();
        context.openKeyboard(steps);
        context.wait();
        context.closeKeyboard();
        near(context.css.scrollY, 0, 0.5, String(steps));
        near(context.view().playerTop, 56, 0.5, String(steps));
        assert.equal(context.outcome(), 'returned');
    }
});

test('the doubt lasts until the keyboard closes, also when the chat gets the focus again', () => {
    for (const steps of [[66.3, 282.3, 182.3], [66.3, 282.3, 0], [66.3, 282.3, 100, 282.3]]) {
        const context = returning();
        context.openKeyboard(steps);
        context.wait();
        for (const more of [60, 90]) {
            refocus(context);
            context.scrollTo(steps.at(-1) + more);
            context.wait();
        }
        assertKept(context, steps.at(-1) + 90, String(steps));
    }
    // A pixel each time the focus changes adds up as well.
    const slow = returning();
    slow.openKeyboard();
    slow.wait();
    for (const y of [281.6, 280.9]) {
        slow.scrollTo(y);
        refocus(slow);
    }
    slow.wait();
    assertKept(slow, 280.9, 'slowly');
});

test('scrolling right before the input, in the same frame, is where it begins', () => {
    const context = returning();
    context.css.scrollY = 200; // its event comes with the next frame
    context.focusOn(context.iframe);
    context.change({ height: 426, visual: 426.3 }, 'visual');
    context.settle();
    near(context.view().playerTop, -144, 0.01, 'not moved');
    context.scrollTo(300);
    context.wait();
    context.closeKeyboard();
    near(context.css.scrollY, 200, 0.5, 'returned to it');
    near(context.view().playerTop, -144, 0.5, 'seen as before');
});

test('the browser may have scrolled already when the keyboard is noticed', () => {
    const context = returning();
    context.focusOn(context.iframe);
    context.change({ height: 426, visual: 426.3, scrollY: 66.3 }, 'visual');
    context.browser.runFrame();
    assertTogether(context, 'the first frame');
});

test('where the browser is known not to keep the page in place, it is not held at all', () => {
    const cases = {
        ancestor: ({ document }) => { document.body.computed = { overflowAnchor: 'none' }; },
        itself: ({ css }) => { css.rootStyle = { overflowAnchor: 'none' }; },
        otherLayout: ({ css }) => { css.rootStyle = { display: 'flex' }; },
        takenPlace: ({ css }) => { css.rootStyle = { content: '"x"' }; }
    };
    for (const [name, act] of Object.entries(cases)) {
        const context = outcomeOf({ setup: (page) => {
            Object.assign(page.css, PHONE);
            act(page);
        } });
        context.openKeyboard();
        context.wait();
        assert.ok(isUntouched(context), name);
        assert.ok(isInView(context.view()), name);
        context.closeKeyboard();
        assert.deepEqual([context.css.scrollY, context.layouts.length], [282.3, 0], name);
    }
});

test('nothing is hidden, scrolled or operated, and no measured height is built in', () => {
    const keyframes = /@keyframes ynv-chat-hold \{\s*from \{ translate: 0 0; \}\s*to \{ translate: 0 var\(--ynv-chat-hold-size\); \}\s*\}/;
    const css = source('chat-fit.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css, keyframes);
    const spacer = /:root:not\(:fullscreen\) \[data-ynv-chat-spacer="active"\]::before \{\s*content: "" !important;\s*display: block !important;\s*height: var\(--ynv-chat-spacer\) !important;\s*\}/;
    assert.match(css, spacer);
    const still = /:root:not\(:fullscreen\):has\(\[data-ynv-chat-spacer="active"\]\[data-ynv-chat-follow="active"\]\) \{\s*overflow-anchor: none !important;\s*\}/;
    assert.match(css, still);
    assert.doesNotMatch(css.replace('transform-origin', '').replace(spacer, ''),
        /overflow(-x|-y)?\s*:|display|visibility|opacity|transform|position|clip|pointer-events|scroll-behavior|scroll-snap|overscroll|touch-action/);
    for (const rule of css.replace(keyframes, '').replace(spacer, '').replace(still, '').split('}').filter((part) => part.trim())) {
        assert.match(rule, /^\s*:root:not\(:fullscreen\) \[data-ynv-chat-(fit|lift|follow|shrink|hold)="active"\]/);
    }
    const code = ['chat-fit-policy.js', 'chat-fit.js'].map(source).join('\n');
    assert.doesNotMatch(code, /\b(426|709|757|596|376|287|231|52|56|130|282|344|400|48|0\.54\d*)\b/);
    assert.doesNotMatch(code, /setAttribute|\.style\b|setProperty|scrollTo|scrollBy|\.click\(|\.focus\(|setTimeout|setInterval|requestAnimationFrame|querySelector|\bfetch\b|\bchrome\.|contentDocument|contentWindow|liveflow/i);
});
