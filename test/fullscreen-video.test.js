const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chatFrame } = require('./fixtures/fake-browser.js');
const { DEVICE, createFullscreenPage } = require('./fixtures/fullscreen-page.js');

const source = (name) => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const applied = (options) => {
    const context = createFullscreenPage(options);
    context.enter();
    context.wait();
    assert.ok(context.isApplied(), context.events.join(' '));
    return context;
};
// Everything of ours is gone from the video.
const assertClean = (context, message) => {
    assert.deepEqual(context.video.attributes, {}, message);
    assert.equal(context.controller.appliedCount(), 0, message);
};

test('device: the covered picture is moved beside the chat with its shape kept', () => {
    const context = createFullscreenPage();
    context.enter();
    context.settle();
    assert.equal(context.isApplied(), false, 'not before the layout has settled');
    assert.deepEqual(context.box(), DEVICE.video);
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate);
    const [left, , width, height] = context.box();
    assert.ok(left + width <= DEVICE.chat[0], 'the chat width is not subtracted twice, and nothing overlaps');
    assert.ok(Math.abs(width / height - 854 / 480) < 0.01);
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
});

test('without the policy (product) the same page is never written to', () => {
    const context = createFullscreenPage({ connect: false });
    context.enter();
    context.wait();
    assert.equal(context.video.writes, 0);
    assert.equal(context.feature.getStatus().reason, 'policy-not-implemented');
});

test('situations that need no correction, or are unclear, are left alone', () => {
    const cases = {
        'no-overlap': { video: [0, 95, 521.4, 293] },
        'topmost:PLAYER': { topmost: 'player' },
        'topmost-unknown': { topmost: null },
        'not-landscape': { view: [411, 857] },
        'player-not-shrunk': { player: [0, 0, 923.4, 411.4] },
        'chat-not-beside-player': { chat: [450, 60, 402, 596] },
        'chat-outside-viewport': { chat: [626.1, 60, 402, 596] }, // device: while the chat slides in
        'chat:OFFSCREEN': { chat: [923.4, 60, 402, 596], player: [0, 36, 521.4, 411.4] },
        'transient:player': { player: [0, 36, 9.4, 411.4] },
        'transient:chat': { chat: [521.4, 60, 9.4, 596] },
        'candidate-not-visible': { player: [0, 236, 521.4, 411.4], video: [96, 236, 732, 412] },
        'picture:intrinsic-size-unavailable': { intrinsic: [0, 0] }
    };
    for (const [reason, overrides] of Object.entries(cases)) {
        const context = createFullscreenPage();
        const topmost = overrides.topmost === 'player' ? { topmost: context.player } : {};
        context.enter({ ...overrides, ...topmost });
        context.wait();
        assert.equal(context.events.at(-1), `BLOCKED:${reason}`);
        assert.equal(context.video.writes, 0, reason);
    }
});

test('chat states, unusual boxes, other fullscreen kinds and foreign DOM are left alone', () => {
    const cases = {
        'chat:HIDDEN': ({ chat }) => { chat.visible = false; },
        'chat:COLLAPSED': ({ iframe }) => iframe.place(null),
        'video-position': ({ page }) => { page.position = 'static'; },
        'capability:nativeChat:MISSING': ({ chat }) => chat.detach(),
        'target-binding:MISMATCH': ({ root }) => { root.attributes['video-id'] = 'BBBBBBBBBBB'; },
        'capability:video:AMBIGUOUS': ({ player, video }) => {
            const copy = Object.create(video);
            copy.getAttribute = () => null;
            player.append(copy);
        }
    };
    for (const [reason, prepare] of Object.entries(cases)) {
        const context = createFullscreenPage();
        prepare(context);
        context.enter();
        if (reason === 'chat:COLLAPSED') { context.iframe.place(null); }
        context.wait();
        assert.equal(context.events.at(-1), `BLOCKED:${reason}`);
        assert.equal(context.video.writes, 0, reason);
    }
    const element = createFullscreenPage();
    element.arrange();
    element.browser.setFullscreen(element.player);
    element.wait();
    assert.equal(element.events.at(-1), 'INACTIVE:fullscreen-ELEMENT');
    assert.equal(element.video.writes, 0);
});

test('a normal landscape page is never corrected, however much is covered', () => {
    for (const narrowMaxWidthPx of [undefined, 420, 1200]) {
        const context = createFullscreenPage({ narrowMaxWidthPx });
        context.arrange();
        context.window.emit('resize');
        assert.equal(context.wait(), 0, 'no timer either');
        assert.equal(context.video.writes, 0);
        const { length } = context.events;
        for (let i = 0; i < 5; i += 1) { context.window.emit('resize'); context.wait(); }
        assert.equal(context.events.at(-1), 'INACTIVE:fullscreen-NONE');
        assert.equal(context.events.length, length, 'the reason is reported once');
    }
});

test('the correction does not undo itself and becomes quiet', () => {
    const context = applied();
    const { writes } = context.video;
    const measurements = context.measurements();
    for (let i = 0; i < 20; i += 1) {
        context.window.emit('resize');
        context.wait();
    }
    assert.equal(context.video.writes, writes, 'nothing is written again');
    assert.equal(context.measurements() - measurements, 20, 'one measurement per event, none by itself');
    assert.equal(context.browser.timers.size + context.browser.frames.size, 0);
    assert.equal(context.events.filter((event) => event.startsWith('RELEASED')).length, 0);
});

test('scrolling and tiny jitter keep the applied values', () => {
    const context = applied();
    const { writes } = context.video;
    for (const dy of [0.3, -0.2, -30, -80, 0]) {
        context.place(context.player, [0, 36 + dy, 521.4, 411.4]);
        [context.chat, context.iframe].forEach((element) => context.place(element, [521.4, 60 + dy, 402, 596]));
        context.window.emit('resize');
        context.wait();
        assert.ok(context.isApplied(), String(dy));
    }
    context.place(context.player, [0, 36, 521.7, 411.4]);
    context.wait();
    assert.equal(context.video.writes, writes, 'a fraction of a pixel');
});

test('closing the chat restores the picture and reopening corrects it again, repeatedly', () => {
    const context = applied();
    for (let i = 0; i < 6; i += 1) {
        context.closeChat();
        context.settle();
        assertClean(context, `close ${i}`);
        assert.deepEqual(context.box(), DEVICE.video);
        if (i % 2) context.wait(); // also when it is reopened before anything settled
        context.openChat();
        context.wait();
        assert.deepEqual(context.box(), DEVICE.candidate, `reopen ${i}`);
    }
});

test('closing the chat before the correction was confirmed is not held against it for one time', () => {
    const context = createFullscreenPage();
    context.enter();
    context.settle();
    context.browser.runTimers();
    context.settle();
    assert.equal(context.events.at(-1), 'APPLIED:unconfirmed');
    context.closeChat();
    context.wait();
    context.openChat();
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate);
});

// Runs up to a correction that is applied but not confirmed yet.
const applyUnconfirmed = (context) => {
    context.settle();
    context.browser.runTimers();
    context.settle();
    assert.equal(context.events.at(-1), 'APPLIED:unconfirmed');
};

test('ordinary interruptions before the confirmation never use up the attempts', () => {
    const interruptions = {
        closed: (context) => context.closeChat(),
        // The close is first seen half way, when the chat is not closed yet.
        sliding: (context) => {
            [context.chat, context.iframe].forEach((element) => context.place(element, [700, 60, 402, 596]));
            context.window.emit('resize');
            context.settle();
            context.closeChat();
        },
        hidden: (context) => { context.chat.visible = false; context.window.emit('resize'); },
        outOfView: (context) => {
            context.place(context.player, [0, 236, 521.4, 411.4]);
            context.window.emit('resize');
        }
    };
    for (const [name, interrupt] of Object.entries(interruptions)) {
        const context = createFullscreenPage();
        context.enter();
        for (let i = 0; i < 4; i += 1) {
            applyUnconfirmed(context);
            interrupt(context);
            context.wait();
            assertClean(context, `${name} ${i}`);
            assert.equal(context.feature.getStatus().failedTrials, 0, `${name} ${i}`);
            context.chat.visible = true;
            context.openChat();
            context.window.emit('resize');
        }
        context.wait();
        assert.deepEqual(context.box(), DEVICE.candidate, name);
        assert.equal(context.events.at(-1), 'APPLIED:confirmed', name);
    }
});

test('a chat found closed only by the check itself is an ordinary close too', () => {
    const context = createFullscreenPage();
    context.enter();
    for (let i = 0; i < 3; i += 1) {
        applyUnconfirmed(context);
        [context.chat, context.iframe].forEach((element) => context.place(element, [923.4, 60, 402, 596])); // silent
        context.wait();
        assertClean(context, String(i));
        context.openChat();
        context.window.emit('resize');
    }
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate);
});

test('a page that closes the chat because of the correction is given up, also after a real close', () => {
    const context = createFullscreenPage();
    let isReacting = true;
    context.page.onLayout = () => {
        if (!isReacting || !context.document.fullscreenElement) return;
        if (context.isApplied()) context.closeChat();
        else context.openChat();
    };
    context.enter();
    context.wait();
    assertClean(context);
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
    assert.equal(context.outcomes.filter((state) => state === 'APPLIED').length, 2);
    isReacting = false;
    context.closeChat();
    context.wait();
    context.openChat();
    context.wait();
    assertClean(context);
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
});

test('a correction without effect is not excused by closing the chat', () => {
    const context = createFullscreenPage({ isEffective: false });
    context.enter();
    for (let i = 0; i < 2; i += 1) {
        context.wait();
        context.closeChat();
        context.wait();
        context.openChat();
    }
    context.wait();
    assert.equal(context.events.filter((event) => event === 'RELEASED:not-effective').length, 2);
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
});

test('a layout that arrives without any event is found by the settled measurement', () => {
    const context = createFullscreenPage();
    context.enter({ player: [0, 36, 923.4, 411.4], chat: [923.4, 60, 402, 596] });
    context.settle();
    context.arrange(); // silent
    context.browser.runTimers();
    context.settle();
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate);
});

test('changes restart the one timer, and a settled measurement does not start another', () => {
    const context = createFullscreenPage();
    context.enter({ chat: [626.1, 60, 402, 596] });
    context.settle();
    for (const left of [600, 570, 540]) {
        [context.chat, context.iframe].forEach((element) => context.place(element, [left, 60, 402, 596]));
        context.window.emit('resize');
        context.settle();
        assert.equal(context.browser.timers.size, 1);
    }
    context.browser.runTimers();
    [context.chat, context.iframe].forEach((element) => context.place(element, [530, 60, 402, 596]));
    context.settle();
    assert.equal(context.browser.timers.size, 0);
    assert.equal(context.video.writes, 0);
});

test('EXIT, rotation, SPA, pagehide, WIDE return and destroy restore the video exactly', () => {
    const cases = {
        exit: (context) => context.exit(),
        rotation: (context) => { context.resize([411, 857]); context.window.emit('resize'); context.browser.runFrame(); },
        elementFullscreen: ({ browser, player }) => browser.setFullscreen(player),
        otherVideo: ({ browser }) => browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB'),
        home: ({ browser }) => browser.navigate('https://www.youtube.com/'),
        pagehide: ({ window }) => window.emit('pagehide'),
        lifecycleDestroy: ({ lifecycle }) => lifecycle.destroy(),
        featureDestroy: ({ feature }) => feature.destroy(),
        controllerDestroy: ({ controller }) => controller.destroy()
    };
    for (const [name, leave] of Object.entries(cases)) {
        const context = applied();
        leave(context);
        assertClean(context, name);
    }
    // The page's own inline style survives.
    const context = createFullscreenPage();
    context.video.attributes.style = 'left: 96px; width: 732px;';
    context.enter();
    context.wait();
    assert.ok(context.isApplied());
    context.exit();
    assert.equal(context.video.attributes.style, 'left: 96px; width: 732px;');
});

test('a waiting correction is cancelled by leaving, and works again after coming back', () => {
    for (const leave of [
        (context) => context.exit(),
        ({ window }) => window.emit('pagehide'),
        ({ browser }) => browser.navigate('https://www.youtube.com/'),
        ({ lifecycle }) => lifecycle.destroy()
    ]) {
        const context = createFullscreenPage();
        context.enter();
        context.settle();
        const [{ callback }] = context.browser.timers.values();
        leave(context);
        assert.equal(context.browser.timers.size, 0);
        callback(); // a timer that had already fired
        context.wait();
        assert.equal(context.video.writes, 0);
    }
    const context = applied();
    context.window.emit('pagehide');
    context.window.emit('pageshow');
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate, 'back/forward cache');
    context.exit();
    context.wait();
    context.enter();
    context.wait();
    assert.deepEqual(context.box(), DEVICE.candidate, 'second fullscreen session');
});

test('a timer of a replaced chat frame does nothing', () => {
    const context = createFullscreenPage();
    context.enter();
    context.settle();
    context.chat.detach();
    context.root.append(chatFrame());
    const measurements = context.measurements();
    context.browser.runTimers();
    assert.equal(context.browser.frames.size, 0);
    assert.equal(context.measurements(), measurements);
    assert.equal(context.video.writes, 0);
});

test('a player or picture that changes shape is followed while all of it stays visible', () => {
    const context = applied();
    context.place(context.player, [0, 0, 521.4, 411.4]);
    Object.assign(context.video, { videoWidth: 480, videoHeight: 480 });
    context.window.emit('resize');
    context.wait();
    assert.deepEqual(context.box(), [55, 0, 411.4, 411.4]);
    context.place(context.player, [0, 0, 500, 411.4]);
    context.wait();
    assert.deepEqual(context.box(), [44.3, 0, 411.4, 411.4]);
    assert.equal(context.events.at(-1), 'APPLIED:confirmed');
});

test('a correction that would leave the viewport is undone, and returns once it fits again', () => {
    const moves = {
        below: ({ place, player }) => place(player, [0, 76, 521.4, 411.4]),
        above: ({ place, player }) => place(player, [0, -110, 521.4, 411.4]),
        // The player stays where it is, but a square picture needs its full height.
        taller: ({ video }) => Object.assign(video, { videoWidth: 480, videoHeight: 480 })
    };
    for (const [name, move] of Object.entries(moves)) {
        const context = applied();
        for (let i = 0; i < 3; i += 1) {
            move(context);
            context.window.emit('resize');
            context.wait();
            assertClean(context, `${name} ${i}`);
            assert.equal(context.events.at(-1), 'RELEASED:candidate-not-visible');
            context.arrange();
            context.window.emit('resize');
            context.wait();
            assert.deepEqual(context.box(), DEVICE.candidate, `${name} ${i}`);
        }
    }
});

test('the lower edge of the player alone does not matter', () => {
    const context = applied();
    context.place(context.player, [0, 50, 521.4, 411.4]); // ends at 461.4, the picture at 402.3
    context.window.emit('resize');
    context.wait();
    assert.deepEqual(context.box(), [0, 109.2, 521.4, 293.1]);
});

test('a value changed by someone else is kept, and this video is left alone', () => {
    const context = applied();
    context.video.setAttribute('data-ynv-fullscreen-fit', 'theirs');
    context.window.emit('resize');
    context.wait();
    assert.deepEqual(context.video.attributes, { 'data-ynv-fullscreen-fit': 'theirs' });
    assert.equal(context.events.at(-1), 'CONFLICT:yielded-for-this-target');
    const { writes } = context.video;
    context.exit();
    context.wait();
    context.enter();
    context.wait();
    assert.equal(context.video.writes, writes);
});

test('a correction that has no effect is withdrawn and given up after two attempts', () => {
    const context = createFullscreenPage({ isEffective: false });
    context.enter();
    for (let i = 0; i < 10; i += 1) {
        context.wait();
        context.window.emit('resize');
        // Each move is a new situation.
        context.place(context.chat, [521.4, 60 + i, 402, 596]);
    }
    context.wait();
    assertClean(context);
    assert.equal(context.events.filter((event) => event === 'RELEASED:not-effective').length, 2);
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
});

test('a page that reacts to the correction cannot make it flicker forever', () => {
    const context = createFullscreenPage();
    // The player grows back whenever the picture was corrected.
    context.page.onLayout = () => {
        if (!context.document.fullscreenElement) return;
        context.place(context.player, context.isApplied() ? [0, 36, 923.4, 411.4] : DEVICE.player);
    };
    context.enter();
    context.wait();
    assertClean(context);
    assert.equal(context.outcomes.filter((state) => state === 'APPLIED').length, 2);
    assert.equal(context.events.at(-1), 'STOPPED:did-not-last');
});

test('a failed write leaves nothing behind and is not repeated by itself', () => {
    const context = createFullscreenPage();
    context.video.setAttribute = () => { throw new Error('AAAAAAAAAAA'); };
    context.enter();
    context.wait();
    assertClean(context);
    assert.equal(context.events.at(-1), 'FAILED:write-failed');
    assert.ok(!context.events.join().includes('AAAA'));
});

test('a failing report neither stops the correction nor its cleanup', () => {
    const context = applied({ probe: () => { throw new Error('broken'); } });
    assert.ok(context.feature.getStatus().reportFailures > 0);
    assert.equal(context.lifecycle.getStatus().failures.result, 0);
    context.exit();
    assertClean(context);
});

test('the stylesheet acts only on the marked video in document fullscreen, by where the panel is', () => {
    const css = source('fullscreen-video.css').replace(/\/\*[\s\S]*?\*\//g, '').replaceAll('\r\n', '\n');
    const SIDES = ['left', 'top', 'width', 'height'];
    const UPRIGHT_MEDIA = '@media (pointer: coarse) and (orientation: portrait), (pointer: coarse) and (max-device-aspect-ratio: 1/1) and (max-width: 540px), (pointer: coarse) and (max-device-aspect-ratio: 1/1) and (min-device-width: 540.02px)';
    assert.equal(css.match(/\{/g).length, 4, 'one rule in each of two media queries');
    assert.ok(css.includes(`${UPRIGHT_MEDIA} {\n    :root:fullscreen video[data-ynv-fullscreen-fit="below"] {`));
    assert.match(css, /@media \(orientation: landscape\) \{\s*:root:fullscreen video\[data-ynv-fullscreen-fit="active"\] \{/);
    assert.deepEqual([...css.matchAll(/^\s+([a-z-]+): var\(--ynv-fit-([a-z]+)\) !important;$/gm)].map(([, a, b]) => [a, b]),
        [...SIDES, ...SIDES].map((name) => [name, name]));
    assert.equal(css.match(/;/g).length, 8);
});

test('the correction touches nothing else', () => {
    const names = ['chat-state.js', 'fullscreen-video-policy.js', 'fullscreen-video.js', 'settled-correction.js'];
    for (const name of names) {
        const code = source(name);
        assert.doesNotMatch(code, /setAttribute|removeAttribute|classList|\.style\b|setProperty|createElement|innerHTML|\.remove\(\)/, name);
        assert.doesNotMatch(code, /\.click\(|dispatchEvent|\.focus\(|scrollTo|scrollBy|\.play\(|\.pause\(|requestFullscreen|exitFullscreen|\.lock\(/, name);
        assert.doesNotMatch(code, /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|cookie|\bchrome\.|contentDocument|contentWindow|postMessage/i, name);
        assert.doesNotMatch(code, /setTimeout|setInterval|requestAnimationFrame|ytd-|movie_player|querySelector|liveflow/i, name);
    }
});
