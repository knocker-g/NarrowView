// The panel and the controls while the page shows its preview for a finger on the seek bar: in
// the product as it is loaded, with touches as a browser tells them. Each event is frozen, so to
// stop or to change one would throw.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct, insertAfter } = require('./fixtures/product-page.js');
const { FakeElement, allowWrites } = require('./fixtures/fake-browser.js');
const { UPRIGHT, createTouchPage } = require('./fixtures/touch-page.js');
const { MOVE_PX, findBlock } = require('../src/seek-preview.js');

const BESIDE = { player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] };
const MARK = 'data-ynv-seek-preview';
const STRIP = 'ytp-fine-scrubbing-enable';

function open({ place = BESIDE, edit = {}, faults = () => false, heard = null } = {}) {
    const page = createTouchPage();
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(UPRIGHT);
    page.window.innerWidth = 923;
    page.window.innerHeight = 411;
    page.window.faults = faults;
    page.window.heard = heard;
    const told = loadProduct(page.window, { edit });
    page.wait();
    const settle = () => { for (let turn = 0; turn < 2; turn += 1) { page.window.emit('resize'); page.wait(); } };
    if (place) page.enter(place);
    settle();
    const bar = page.player.querySelector('.ytp-progress-bar-container');
    const send = (type, points, { changed = points, target = bar, isTrusted = true } = {}) => {
        const list = (all) => Object.freeze(all.map(([clientX, clientY, identifier = 1]) => Object.freeze({ clientX, clientY, identifier })));
        for (const listener of page.browser.listenersOf(type)) listener(Object.freeze({ type, target, touches: list(points), changedTouches: list(changed), timeStamp: 0, isTrusted, composedPath: () => [] }));
    };
    const drag = (...points) => {
        send('touchstart', [points[0]]);
        points.slice(1).forEach((point) => send('touchmove', [point]));
    };
    const lift = (type = 'touchend') => { send(type, [], { changed: [[600, 380]] }); page.wait(); };
    // The page leaves its strip open, or closes it by its own button.
    const setStrip = (isOpen) => {
        page.setClass(STRIP, isOpen);
        return page.browser.changeAttribute(page.player, 'class', page.player.classes.join(' '));
    };
    return Object.assign(page, {
        told, bar, send, drag, lift, setStrip, settle, isAway: () => page.root.getAttribute(MARK) !== null,
        marks: () => [...Object.keys(page.root.attributes), ...Object.keys(page.player.attributes), ...Object.keys(page.chat.attributes)].filter((name) => name.includes('ynv') && name !== MARK).sort().join()
    });
}
const ALONG = [[200, 385], [214, 385], [500, 385]];

test('a finger that moves along the bar makes the panel stand back, and its end brings it back', () => {
    for (const end of ['touchend', 'touchcancel']) {
        const page = open();
        const before = [page.marks(), page.box().join(), page.chat.rect.join()];
        page.drag(...ALONG);
        assert.equal(page.isAway(), true, 'at once');
        page.settle();
        assert.deepEqual([page.isAway(), page.marks(), page.box().join(), page.chat.rect.join()], [true, ...before], 'and all else is as it was');
        page.lift(end);
        assert.deepEqual([page.isAway(), page.marks()], [false, before[0]], end);
        assert.deepEqual(page.told, []);
    }
});

test('a tap hides nothing, and neither does a finger that is not on the bar, or cannot move it', () => {
    const page = open();
    page.drag([200, 385], [200 + MOVE_PX - 1, 385]);
    assert.equal(page.isAway(), false, 'a tap that trembles');
    page.lift();
    page.drag([200, 385], [200, 385 - MOVE_PX]);
    assert.equal(page.isAway(), true, 'up counts as well');
    page.lift();
    const on = (target) => {
        page.send('touchstart', [ALONG[0]], { target });
        page.send('touchmove', [ALONG[2]], { target });
        const isAway = page.isAway();
        page.lift();
        return isAway;
    };
    assert.equal(on(page.video), false);
    assert.equal(on(page.chat), false);
    const strip = allowWrites(new FakeElement('div', { classes: ['ytp-fine-scrubbing'] }));
    page.bar.append(strip);
    assert.deepEqual([on(strip), on(page.bar)], [false, true], 'the strip lies in the box of the bar');
    page.bar.attributes['aria-disabled'] = 'true';
    assert.equal(on(page.bar), false, 'a live stream that cannot be moved');
    page.bar.attributes['aria-disabled'] = 'false';
    page.send('touchstart', [ALONG[0]], { isTrusted: false });
    page.send('touchmove', [ALONG[2]]);
    assert.equal(page.isAway(), false, 'not of a finger');
});

test('from 10 on it is no tap, and a tap is not even measured', () => {
    const page = open();
    page.drag([200, 385], [209, 385]);
    assert.equal(page.isAway(), false);
    page.send('touchend', [], { changed: [[209, 385]] });
    assert.equal(page.browser.frames.size, 0);
    page.drag([200, 385], [210, 385]);
    assert.equal(page.isAway(), true);
    page.send('touchend', [], { changed: [[210, 385]] });
    assert.equal(page.browser.frames.size, 1);
});

test('a second finger on the bar begins nothing while the first is elsewhere', () => {
    const page = open();
    page.send('touchstart', [[300, 100, 2]], { target: page.video });
    page.send('touchstart', [[300, 100, 2], ALONG[0]], { changed: [ALONG[0]] });
    page.send('touchmove', [[300, 100, 2], ALONG[2]], { changed: [ALONG[2]] });
    assert.equal(page.isAway(), false);
});

test('a strip that the page leaves open keeps it away until the page closes that', () => {
    const page = open();
    const player = page.player;
    const isWatched = () => [...page.browser.observers.mutation].some((observer) => observer.targets.get(player)?.attributeFilter?.includes('class'));
    page.drag(...ALONG, [500, 300]);
    assert.equal(isWatched(), false, 'nothing is watched for a finger');
    page.send('touchend', [], { changed: [[500, 300]] });
    page.setStrip(true);
    page.wait();
    assert.deepEqual([page.isAway(), isWatched()], [true, true]);
    const watching = () => [...page.browser.observers.mutation].filter((observer) => observer.targets.has(player));
    const first = watching();
    page.settle();
    assert.equal(page.isAway(), true);
    assert.equal(watching().every((observer, at) => observer === first[at]), true, 'not watched anew each time');
    page.browser.changeAttribute(player, 'class', player.classes.join(' '));
    assert.equal(page.browser.frames.size, 0, 'another class of the player is no news');
    assert.equal(page.setStrip(false) > 0, true);
    page.wait();
    assert.deepEqual([page.isAway(), isWatched()], [false, false]);
});

test('a second finger does not bring it back, and one that is lost does not keep it away', () => {
    const page = open();
    page.drag(...ALONG);
    page.send('touchstart', [ALONG[2], [100, 100, 2]], { changed: [[100, 100, 2]], target: page.video });
    page.send('touchend', [ALONG[2]], { changed: [[100, 100, 2]] });
    page.settle();
    assert.equal(page.isAway(), true);
    // The end of this one is never told: what it was on is gone.
    page.send('touchstart', [[300, 100, 3]], { target: page.video });
    page.settle();
    assert.equal(page.isAway(), false, 'the next touch tells that it is gone');
    page.drag(...ALONG);
    page.bar.detach();
    page.settle();
    assert.equal(page.isAway(), false, 'or the next measurement');
    const other = open();
    other.drag(...ALONG);
    for (const [pointerType, isPrimary, isAway] of [['mouse', true, true], ['touch', false, true], ['touch', true, false]]) {
        for (const listener of other.browser.listenersOf('pointerup')) listener(Object.freeze({ type: 'pointerup', pointerType, isPrimary, target: other.root }));
        other.wait();
        assert.equal(other.isAway(), isAway, `${pointerType} ${isPrimary}`);
    }
});

test('turned, out of fullscreen, another video: it is back, also while the finger stays', () => {
    const changes = {
        turned: (page) => { page.window.innerWidth = 800; page.window.emit('resize'); page.wait(); },
        left: (page) => {
            page.document.fullscreenElement = null;
            page.browser.emitDocument('fullscreenchange', page.document);
            assert.equal(page.isAway(), false, 'before anything is measured');
            page.leave();
            page.wait();
        },
        'another video': (page) => {
            page.browser.navigate('https://www.youtube.com/watch?v=BBBBBBBBBBB');
            assert.equal(page.isAway(), false, 'before anything is measured');
            page.root.attributes['video-id'] = 'BBBBBBBBBBB';
            page.window.emit('resize');
            page.wait();
        }
    };
    for (const [name, change] of Object.entries(changes)) {
        const page = open();
        page.drag(...ALONG);
        assert.equal(page.isAway(), true);
        change(page);
        assert.equal(page.isAway(), false, name);
        page.send('touchmove', [[520, 385]]);
        assert.equal(page.isAway(), false, `${name}: not by the same finger again`);
        page.send('touchend', [], { changed: [[520, 385]] });
        page.wait();
        assert.deepEqual([page.isAway(), page.told], [false, []], name);
    }
});

test('a player that is not known any more ends it', () => {
    const page = open();
    page.drag(...ALONG);
    page.setClass('ytp-delhi-modern', false);
    page.settle();
    assert.deepEqual([page.isAway(), page.told], [false, []]);
});

test('without a word of another chat it is measured first', () => {
    const page = open();
    page.send('touchstart', [ALONG[0]]);
    page.chat.querySelector('iframe').detach(); // the page puts in another one
    page.send('touchmove', [ALONG[2]]);
    assert.deepEqual([page.isAway(), page.browser.frames.size], [false, 1]);
});

test('for diagnosis it tells when the panel stands back and why it returns', () => {
    const heard = [];
    const page = open({ heard: (...what) => heard.push(what), edit: { 'src/corrections.js': (source) => source.replace('onPreview = null', 'onPreview = window.heard') } });
    page.drag(...ALONG);
    page.lift();
    assert.deepEqual(heard, [['away', 'finger'], ['back', 'over']]);
});

test('told of something else in the same moment it waits for the next frame', () => {
    const page = open();
    page.send('touchstart', [ALONG[0]]);
    page.window.emit('resize');
    page.send('touchmove', [ALONG[2]]);
    assert.equal(page.isAway(), false);
    page.browser.runFrame();
    assert.equal(page.isAway(), true);
});

test('a fault takes back this one alone, and brings the panel back', () => {
    let isBroken = false;
    const page = open({
        faults: () => isBroken,
        edit: { 'src/seek-preview.js': (source) => insertAfter('function watch({ touchControls, elements }) {', "if (window.faults()) throw new Error('SECRET');")(source) }
    });
    const before = page.marks();
    page.drag(...ALONG);
    assert.equal(page.isAway(), true);
    isBroken = true;
    page.settle();
    assert.deepEqual([page.isAway(), page.marks(), page.told], [false, before, ['YouTubeNarrowView: SUBSCRIBER_FAILED:result:seekPreview']]);
    const without = open({ edit: { 'src/seek-preview.js': () => "throw new Error('SECRET');" } });
    without.drag(...ALONG);
    assert.deepEqual([without.isAway(), without.marks()], [false, before], 'the others work without it');
});

test('the readings: a panel that stands back by our mark is as open as before', () => {
    const page = open();
    page.chat.getBoundingClientRect = () => page.video.getBoundingClientRect(); // on the picture, so that it is asked for
    const read = () => { page.settle(); return page.window.YouTubeNarrowViewRuntime.getCurrent().snapshot.stage; };
    // As the style sheet does: clear, and touches go through.
    page.chat.checkVisibility = ({ opacityProperty }) => !(opacityProperty && page.isAway());
    const { elementsFromPoint } = page.document;
    page.document.elementsFromPoint = (x, y) => (page.isAway() ? [page.root] : elementsFromPoint(x, y));
    const before = read();
    page.drag(...ALONG);
    const during = read();
    assert.deepEqual([during.chatVisible, during.topmost], [before.chatVisible, before.topmost]);
    assert.equal(before.chatVisible.value, true);
    assert.equal(before.topmost.owner, 'CHAT');
    page.lift();
    page.chat.checkVisibility = ({ opacityProperty }) => !opacityProperty;
    assert.equal(read().chatVisible.value, false, 'what the page makes clear counts as before');
});

test('rules', () => {
    assert.equal(findBlock({ touchControls: { isTouch: true, isKnown: true } }), null);
    assert.equal(findBlock({ touchControls: { isTouch: false } }), 'no-touch-input');
    assert.equal(findBlock({ touchControls: { isTouch: true, isKnown: false } }), 'unknown-look');
});

test('the style sheet: clear and out of reach, never away, and the panel only beside the player', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/seek-preview.css'), 'utf8').replaceAll('\r\n', '\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/^ {4}(\S[^{}]*) \{([^}]*)\}/gm)].map(([, selector, body]) => [selector, body.split(';').map((line) => line.trim()).filter(Boolean)]);
    assert.deepEqual(rules.map(([, body]) => body), [['opacity: 0 !important', 'pointer-events: none !important'], ['opacity: 0 !important'], ['pointer-events: none !important']]);
    for (const [selector] of rules) assert.ok(selector.split(/,\s*(?=[:y])/).every((part) => part.includes(`ytd-watch-flexy[${MARK}]`)), selector);
    assert.match(rules[0][0], /^:root:fullscreen .*\[fullscreen\]\[panel-expanded\] > #full-bleed-container > #panels-full-bleed-container$/);
    assert.match(css.slice(0, css.indexOf(rules[0][0])), /@media \(pointer: coarse\) and \(orientation: landscape\) \{\s*$/);
    // The preview itself, the bar, the title and the picture are not named.
    assert.doesNotMatch(css, /:has\(|fine-scrubbing|ytp-tooltip|progress-bar|ytp-preview|video|title|display|visibility|transform/);
});
