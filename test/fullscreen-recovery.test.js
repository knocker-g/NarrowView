// Another video of a playlist in fullscreen: the correction has to come back also when
// the page finishes its move without any event, and must not ask forever.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chatFrame } = require('./fixtures/fake-browser.js');
const { DEVICE, createFullscreenPage } = require('./fixtures/fullscreen-page.js');
const { SETTLE_MS } = require('../src/settled-correction.js');
const { QUIET_CHECKS_MS } = require('../src/fullscreen-video-policy.js');

const repository = path.join(__dirname, '..');
const watch = (id, list = 'PLexample') => `https://www.youtube.com/watch?v=${id.repeat(11)}&list=${list}`;
const SLIDING = [626, 60, 402, 596]; // the chat, while it slides in

function tellId(page, id) {
    page.root.attributes['video-id'] = id.repeat(11);
    for (const observer of [...page.browser.observers.mutation]) {
        if (observer.targets.get(page.root)?.attributeFilter?.includes('video-id')) {
            observer.callback([{ type: 'attributes', target: page.root, attributeName: 'video-id' }]);
        }
    }
}
function next(page, id, list) {
    page.browser.navigate(watch(id, list));
    tellId(page, id);
}
const delays = (page) => [...page.browser.timers.values()].map(({ delay }) => delay);
// Fires what is due and lets the page react.
function step(page) {
    page.browser.runTimers();
    page.settle();
}
// Until nothing is waiting. Returns the waits there were.
function finish(page) {
    const waits = [];
    page.settle();
    for (let count = 0; page.browser.timers.size; count += 1) {
        assert.ok(count < 10, 'timers never stop');
        waits.push(...delays(page));
        step(page);
    }
    return waits;
}
function watching({ product = false } = {}) {
    const page = createFullscreenPage();
    if (product) {
        page.lifecycle.destroy();
        const context = vm.createContext({ window: page.window, URL, structuredClone });
        for (const file of JSON.parse(fs.readFileSync(path.join(repository, 'manifest.json'), 'utf8')).content_scripts[0].js) {
            vm.runInContext(fs.readFileSync(path.join(repository, file), 'utf8'), context, { filename: file });
        }
    }
    page.browser.navigate(watch('A'));
    page.enter();
    page.wait();
    assert.deepEqual(page.box(), DEVICE.candidate);
    return page;
}
const QUIET = {
    'the chat moves to its place': (page) => page.place(page.chat, SLIDING),
    'the player is on top for a while': (page) => { page.document.topmost = page.player; },
    'nothing can be told about what is on top': (page) => { page.document.topmost = null; },
    'something else is on top for a while': (page) => { page.document.topmost = page.details; },
    'the page is still scrolled': (page) => { for (const box of [page.player, page.chat, page.iframe]) page.place(box, [box.rect[1], box.rect[0] + 230, box.rect[2], box.rect[3]]); }
};

for (const product of [false, true]) {
    test(`the next video is corrected although nothing tells that ${product ? 'its page is ready (product)' : 'its page is ready'}`, () => {
        for (const [name, disturb] of Object.entries(QUIET)) {
            for (const count of [1, 2]) {
                const page = watching({ product });
                next(page, 'B');
                assert.equal(page.isApplied(), false, 'the one of the last video is gone');
                disturb(page);
                page.settle();
                step(page); // settled, and blocked
                for (let check = 1; check < count; check += 1) step(page);
                assert.equal(page.isApplied(), false, name);
                page.arrange(); // without a word
                finish(page);
                assert.deepEqual(page.box(), DEVICE.candidate, `${name}, found by check ${count}`);
                assert.equal(page.document.fullscreenElement, page.document);
            }
        }
    });
}

test('a page that stays blocked is measured twice more for each video, and never again', () => {
    for (const [name, disturb] of Object.entries(QUIET)) {
        const page = watching();
        next(page, 'B');
        disturb(page);
        const writes = page.video.writes;
        assert.deepEqual(finish(page), [SETTLE_MS, ...QUIET_CHECKS_MS], name);
        const measured = page.measurements();
        // A change that is told has its settled measurement, but renews nothing.
        page.place(page.chat, page.chat.rect[0] === 60 ? [621, 60, 402, 590] : [621, page.chat.rect[0], 402, 590]);
        assert.deepEqual(finish(page), [SETTLE_MS], name);
        assert.ok(page.measurements() - measured <= 3);
        assert.deepEqual([page.isApplied(), page.video.writes], [false, writes], name);
        next(page, 'C');
        page.arrange();
        finish(page);
        assert.equal(page.isApplied(), true, name);
    }
});

test('a change that is told while it waits starts the wait anew and costs none', () => {
    const page = watching();
    next(page, 'B');
    page.document.topmost = page.player;
    page.settle();
    step(page);
    for (let count = 0; count < 4; count += 1) {
        assert.deepEqual(delays(page), [QUIET_CHECKS_MS[0]]);
        page.place(page.chat, [521.4, 60, 402, 590 - count]);
        page.settle();
        assert.deepEqual(delays(page), [SETTLE_MS], 'one timer');
        step(page);
    }
    assert.deepEqual(finish(page), [...QUIET_CHECKS_MS]);
});

test('what the page tells by itself, or what is no reason to wait, is not asked again', () => {
    const cases = {
        'the player has the full width': (page) => page.place(page.player, [0, 36, 923, 411]),
        'the document is still that of the other video': (page) => { page.root.attributes['video-id'] = 'A'.repeat(11); },
        'there is no chat': (page) => page.chat.detach(),
        'the chat is hidden': (page) => { page.chat.visible = false; },
        'the picture is not known yet': (page) => { page.video.videoWidth = 0; },
        'the phone is upright': (page) => page.resize([411, 857]),
        'everything is in place': () => {}
    };
    for (const [name, change] of Object.entries(cases)) {
        const page = watching();
        next(page, 'B');
        change(page);
        assert.ok(finish(page).every((delay) => delay === SETTLE_MS), name);
    }
});

test('only another video that comes in fullscreen has these checks', () => {
    const first = createFullscreenPage();
    first.enter({ topmost: null });
    assert.deepEqual(finish(first), [SETTLE_MS], 'entering');
    const outside = createFullscreenPage();
    next(outside, 'B');
    outside.enter({ topmost: null });
    assert.deepEqual(finish(outside), [SETTLE_MS], 'the video came before');
    const page = watching();
    page.document.topmost = null;
    page.closeChat();
    page.settle();
    page.openChat();
    assert.deepEqual(finish(page), [SETTLE_MS], 'the same video');
    page.browser.navigate('https://www.youtube.com/feed/subscriptions');
    page.browser.navigate(watch('B'));
    tellId(page, 'B');
    assert.deepEqual(finish(page), [SETTLE_MS], 'by way of another page');
    const back = watching();
    next(back, 'B');
    finish(back);
    back.exit();
    finish(back);
    back.enter({ topmost: null });
    assert.deepEqual(finish(back), [SETTLE_MS], 'left in between');
    const both = createFullscreenPage();
    both.window.location.href = watch('B'); // told together with fullscreen
    both.root.attributes['video-id'] = 'B'.repeat(11);
    both.enter({ topmost: null });
    assert.deepEqual(finish(both), [SETTLE_MS], 'the last video was not in fullscreen');
    next(page, 'B', 'PLother');
    assert.deepEqual(finish(page), [SETTLE_MS, ...QUIET_CHECKS_MS], 'another list is another target');
});

test('leaving while it waits ends it: no timer, no measurement, no write', () => {
    const leave = {
        fullscreen: (page) => page.exit(),
        page: (page) => page.browser.navigate('https://www.youtube.com/'),
        pagehide: (page) => page.window.emit('pagehide'),
        destroy: (page) => page.lifecycle.destroy()
    };
    for (const [name, act] of Object.entries(leave)) {
        const page = watching();
        next(page, 'B');
        page.document.topmost = page.player;
        page.settle();
        step(page);
        const [stale] = [...page.browser.timers.values()];
        assert.equal(stale.delay, QUIET_CHECKS_MS[0]);
        act(page);
        assert.equal(page.browser.timers.size, 0, name);
        page.arrange();
        page.settle(); // what the page tells about its new sizes
        const [writes, measured] = [page.video.writes, page.measurements()];
        if (name !== 'fullscreen') stale.callback(); // the target is gone, so it does nothing
        page.settle();
        assert.deepEqual([page.video.writes, page.measurements(), page.isApplied()], [writes, measured, false], name);
    }
});

test('a quick series of videos leaves one timer and corrects the last one', () => {
    const page = watching();
    for (const id of ['B', 'C', 'B', 'A', 'D']) {
        next(page, id);
        page.document.topmost = page.player;
        page.settle();
        step(page);
        assert.deepEqual(delays(page), [QUIET_CHECKS_MS[0]], id);
    }
    page.arrange();
    finish(page);
    assert.deepEqual(page.box(), DEVICE.candidate);
});

test('another chat frame while it waits is measured by its own event', () => {
    const page = watching();
    next(page, 'B');
    page.document.topmost = page.player;
    page.settle();
    step(page);
    page.chat.detach();
    const frame = page.root.append(chatFrame());
    [frame, ...frame.children].forEach((box) => page.place(box, DEVICE.chat));
    step(page); // nobody has told yet
    assert.equal(page.isApplied(), false);
    page.document.topmost = frame.children[0];
    page.browser.mutate(page.root, { added: [frame], removed: [page.chat] });
    finish(page);
    assert.deepEqual(page.box(), DEVICE.candidate);
});

test('the attempts that are used up are not given back', () => {
    const page = watching();
    next(page, 'B');
    page.settle();
    for (let count = 0; count < 2; count += 1) {
        step(page); // applied, not confirmed
        page.place(page.player, [0, 36, 923.4, 411.4]);
        page.settle();
        page.openChat();
        page.settle();
    }
    finish(page);
    assert.deepEqual([page.feature.getStatus().state, page.feature.getStatus().reason], ['STOPPED', 'did-not-last']);
});
