const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { FakeElement, watchRoot, createBrowser } = require('./fixtures/fake-browser.js');
const { LIMIT, exportCompact } = require('../src/compact-export.js');

const repository = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(repository, file), 'utf8');
const { js } = JSON.parse(read('trial/manifest.json')).content_scripts[1];
const FIRST = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const SECRET = 'SECRET';

// The structure of the player files served in December 2026: a box, a button and
// the image in it. Synthetic: real layout is checked in Chrome.
function createLogo({ rect = [220, 340, 40, 40], tag = 'button', attributes = {}, image = {}, box = {}, classes = [] } = {}) {
    const picture = new FakeElement('img', {
        classes: ['branding-img'], rect, attributes: { src: `https://yt3.example/${SECRET}`, 'aria-label': SECRET }
    });
    Object.assign(picture, { complete: true, naturalWidth: 40, computed: { opacity: '0.7' }, ...image });
    const control = new FakeElement(tag, { classes: ['branding-img-container'], rect: rect && [rect[0], rect[1], 44, 44], attributes, children: [picture] });
    if (tag === 'button' || tag === 'a') control.tabIndex = 0;
    return Object.assign(new FakeElement('div', { classes: ['iv-branding', ...classes], rect, attributes: { id: SECRET }, children: [control] }), box);
}

function createPage({ logos = [createLogo()], root = watchRoot('AAAAAAAAAAA'), href = FIRST } = {}) {
    const browser = createBrowser({ href, root });
    const { window, document } = browser;
    const player = root.querySelector('#movie_player');
    const video = root.querySelector('video');
    Object.assign(video, { videoWidth: 854, videoHeight: 480 });
    const area = player.append(new FakeElement('div', { classes: ['ytp-iv-player-content'], rect: [68, 12, 388, 208] }));
    logos.forEach((logo) => area.append(logo));
    // What is on top at a point: the last of the boxes that hold it.
    const stack = [];
    const holds = ({ rect }, x, y) => rect && y >= rect[0] && y < rect[0] + rect[3] && x >= rect[1] && x < rect[1] + rect[2];
    document.elementsFromPoint = (x, y) => [
        ...stack, ...logos.flatMap((logo) => logo.querySelectorAll('img')), video
    ].filter((element) => holds(element, x, y));
    let collector = null;
    let controls = null;
    window.performance = { now: () => 1 };
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(diagnostics, given) { collector = diagnostics; controls = given; }, setBoot() {}, refresh() {}
    };
    const context = vm.createContext({ window, URL, structuredClone });
    js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    browser.runFrame();
    const branding = () => JSON.parse(collector.exportCompact('summary')).branding;
    return {
        browser, window, document, root, player, video, area, stack, branding,
        get collector() { return collector; },
        open() { controls.readBeforePanel(); return branding(); },
        copy() { controls.readDetails(); return branding(); }
    };
}
const statusOf = (view) => [view.status, view.reason].filter(Boolean).join(':');

test('a logo is told by its known structure, with its place, its size and what a finger reaches', () => {
    const page = createPage();
    assert.equal(page.branding(), undefined, 'nothing is read before it is asked for');
    const view = page.open();
    assert.deepEqual([view.status, view.when, view.counts, view.controls, view.fullscreen], ['MEASURED', 'BEFORE_PANEL', [1, 1, 1, 1], 'SHOWN', 'NONE']);
    const [logo] = view.candidates;
    // The picture is 412 x 231.6, told in whole pixels.
    assert.deepEqual(view.picture, [412, 232]);
    assert.deepEqual([logo.structure, logo.size, logo.tapSize, logo.centre, logo.inPicture], ['KNOWN', [40, 40], [44, 44], [87, 79], 1]);
    assert.equal(logo.ofPicture, 0.017);
    assert.equal(logo.opacity, 0.7);
    assert.deepEqual([logo.use, logo.clues], ['BUTTON', ['BUTTON', 'FOCUSABLE']]);
    assert.equal(logo.hits, 'SELF', 'the same at all five points');
    assert.equal(view.corners, undefined);
});

test('a link is told apart from a button, and no clue means that the use is unknown', () => {
    const look = (options) => createPage({ logos: [createLogo(options)] }).open().candidates[0];
    assert.equal(look({ tag: 'a', attributes: { href: `https://www.youtube.com/${SECRET}` } }).use, 'LINK');
    assert.equal(look({ tag: 'div', attributes: { role: 'link' } }).use, 'LINK');
    assert.equal(look({ tag: 'div', attributes: { role: 'button' } }).use, 'BUTTON');
    const plain = look({ tag: 'div' });
    assert.deepEqual([plain.use, plain.clues, plain.tapSize], ['UNKNOWN', [], null]);
    const odd = look({ tag: 'div', attributes: { role: SECRET }, image: { complete: false, computed: { pointerEvents: 'none' } } });
    assert.deepEqual([odd.use, odd.clues], ['UNKNOWN', ['OTHER_ROLE', 'IGNORES_POINTER', 'IMAGE_NOT_LOADED']]);
    assert.deepEqual(look({ attributes: { 'aria-disabled': 'true', 'aria-hidden': 'true' } }).clues,
        ['BUTTON', 'DISABLED', 'FOCUSABLE', 'HIDDEN_FROM_READERS']);
});

test('a link or a transparent box around the logo counts too', () => {
    const page = createPage();
    const link = new FakeElement('a', { attributes: { href: SECRET } });
    link.computed = { opacity: '0.5' };
    const [logo] = page.area.children;
    logo.detach();
    link.append(logo);
    page.area.append(link);
    const [candidate] = page.open().candidates;
    assert.deepEqual([candidate.use, candidate.opacity], ['LINK', 0.35]);
});

test('missing, not rendered, not visible and several are different answers', () => {
    const none = createPage({ logos: [] }).open();
    assert.deepEqual([none.status, none.counts, none.candidates], ['NOT_FOUND', [0, 0, 0, 0], undefined]);
    assert.deepEqual(none.corners, Array(4).fill('VIDEO'), 'a hint, not a candidate');
    assert.equal(createPage({ logos: [createLogo({ rect: null })] }).open().status, 'NOT_RENDERED');
    assert.equal(createPage({ logos: [createLogo({ rect: [220, 340, 0, 0] })] }).open().status, 'NOT_RENDERED');
    const hidden = createPage({ logos: [createLogo({ image: { visible: false } })] }).open();
    assert.deepEqual([hidden.status, hidden.counts], ['NOT_VISIBLE', [1, 1, 1, 0]]);
    const several = createPage({ logos: [createLogo(), createLogo({ rect: [70, 20, 40, 40] }), createLogo({ rect: [70, 90, 40, 40] })] }).open();
    assert.deepEqual([several.status, several.counts, several.candidates.length], ['AMBIGUOUS', [3, 3, 3, 3], 2]);
    // Its image is on the way: the box alone is not called the known structure.
    const noImage = createLogo();
    noImage.querySelector('img').rect = null;
    assert.equal(createPage({ logos: [noImage] }).open().candidates[0].structure, 'WITHOUT_IMAGE');
    const nested = createPage();
    nested.area.children[0].append(createLogo());
    assert.deepEqual(nested.open().counts, [2, 1, 1, 1]);
});

test('other parts of the player and of the page are never taken for the logo', () => {
    const parts = ['caption-window', 'video-ads', 'ytp-ce-element', 'ytp-chrome-bottom', 'iv-promo', 'html5-endscreen'];
    for (const name of parts) {
        const page = createPage({ logos: [] });
        // In the very corner, and with a logo-like structure in it.
        page.player.append(new FakeElement('div', { classes: [name], rect: [220, 340, 40, 40], children: [createLogo()] }));
        page.stack.push(page.player.children.at(-1));
        const view = page.open();
        assert.deepEqual([view.status, view.counts], ['NOT_FOUND', [1, 0, 0, 0]], name);
    }
    // The same structure outside of the player: another extension, or another player.
    const outside = createPage({ logos: [] });
    outside.root.append(createLogo());
    outside.document.body.append(createLogo());
    assert.deepEqual([outside.open().status, outside.branding().counts], ['NOT_FOUND', [0, 0, 0, 0]]);
    // An image in the corner alone is not one either.
    const image = createPage({ logos: [] });
    image.area.append(new FakeElement('img', { rect: [220, 340, 40, 40] }));
    assert.equal(image.open().status, 'NOT_FOUND');
});

test('what covers the logo is told by one word, and the diagnosis itself as not observed', () => {
    const over = (element, inPlayer = true) => {
        const page = createPage();
        element.rect = [235, 355, 10, 10]; // only the middle of it
        if (inPlayer) page.player.append(element);
        page.stack.push(element);
        const { hits } = page.open().candidates[0];
        assert.deepEqual([hits[1], hits[4]], ['SELF', 'SELF']);
        return hits[0];
    };
    const part = (name) => new FakeElement('div', { classes: [name] });
    assert.equal(over(part('caption-window')), 'CAPTIONS');
    assert.equal(over(part('ytp-ad-module')), 'AD');
    assert.equal(over(part('ytp-ce-element')), 'END_SCREEN');
    assert.equal(over(part('ytp-cards-teaser')), 'CARD');
    assert.equal(over(part('ytp-gradient-bottom')), 'CONTROLS');
    assert.equal(over(part('unknown')), 'PLAYER_OTHER');
    assert.equal(over(part('unknown'), false), 'EXTERNAL');
    assert.equal(over(new FakeElement('div', { id: 'ynv-diagnostic-host' }), false), 'NOT_OBSERVED');
    const outOfView = createPage();
    outOfView.document.elementsFromPoint = () => [];
    assert.equal(outOfView.open().candidates[0].hits, 'OUTSIDE_VIEW');
});

test('during an ad and on other pages there is nothing to judge', () => {
    const ad = createPage();
    ad.player.classes.push('ad-showing');
    assert.equal(statusOf(ad.open()), 'OUT_OF_SCOPE:ad-showing');
    ad.player.classes.pop();
    assert.equal(ad.copy().status, 'MEASURED', 'a copy takes it again');
    const home = createPage({ href: 'https://www.youtube.com/' });
    assert.equal(statusOf(home.open()), 'OUT_OF_SCOPE:not-watch');
});

test('a player or a video that is not known for sure is not judged', () => {
    const twice = createPage();
    twice.player.append(new FakeElement('video', { classes: ['html5-main-video'] }));
    assert.equal(statusOf(twice.open()), 'UNAVAILABLE:video:AMBIGUOUS');
    const moved = createPage();
    moved.video.detach();
    moved.root.append(moved.video);
    assert.equal(statusOf(moved.open()), 'UNAVAILABLE:video-outside-player');
    const unsettled = createPage();
    unsettled.root.attributes['video-id'] = 'BBBBBBBBBBB';
    assert.equal(statusOf(unsettled.open()), 'UNAVAILABLE:no-current-measurement');
    const mismatch = createPage({ root: watchRoot('BBBBBBBBBBB') });
    assert.equal(statusOf(mismatch.open()), 'UNAVAILABLE:target:MISMATCH');
    const broken = createPage();
    broken.document.elementsFromPoint = () => { throw new TypeError(SECRET); };
    const view = broken.open();
    assert.deepEqual([view.status, view.errorType], ['ERROR', 'TypeError']);
    assert.doesNotMatch(broken.collector.exportText(), /SECRET/);
});

test('without a known picture the logo is still told, but no share of it', () => {
    const page = createPage();
    page.video.videoWidth = 0;
    const view = page.open();
    assert.equal(view.picture, 'intrinsic-size-unavailable');
    const [{ centre, inPicture, ofPicture, size }] = view.candidates;
    assert.deepEqual([centre, inPicture, ofPicture, size], [null, null, null, [40, 40]]);
});

test('a logo beside the picture does not cover it', () => {
    const page = createPage({ logos: [createLogo({ rect: [400, 340, 40, 40] })] });
    const [{ inPicture, ofPicture }] = page.open().candidates;
    assert.deepEqual([inPicture, ofPicture], [0, 0]);
});

test('a reading does not outlive its video, its player, the fullscreen state or the size of the video', () => {
    const changes = {
        video(page) {
            page.browser.navigate(FIRST.replace(/A+$/, 'BBBBBBBBBBB'));
            page.root.attributes['video-id'] = 'BBBBBBBBBBB';
        },
        sameVideoAgain(page) {
            page.browser.navigate(FIRST.replace(/A+$/, 'BBBBBBBBBBB'));
            page.browser.navigate(FIRST);
        },
        player(page) {
            const [player] = page.root.children;
            const next = new FakeElement('video', { classes: ['html5-main-video'], rect: page.video.rect });
            page.video.detach();
            player.append(next);
            page.browser.mutate(player, { added: [next], removed: [page.video] });
        },
        fullscreen: (page) => page.browser.setFullscreen(page.document),
        size(page) {
            page.video.place([56, 0, 300, 169]);
            page.browser.window.emit('resize');
        }
    };
    for (const [name, change] of Object.entries(changes)) {
        const page = createPage();
        assert.equal(page.open().status, 'MEASURED');
        change(page);
        assert.ok(['UNAVAILABLE:no-current-measurement', 'DISCARDED:page-changed'].includes(statusOf(page.branding())), `${name}: not measured yet`);
        assert.equal(page.branding().candidates, undefined);
        page.browser.runFrame();
        const old = page.branding();
        assert.deepEqual([statusOf(old), old.candidates], ['DISCARDED:page-changed', undefined], name);
        const again = page.copy();
        assert.deepEqual([again.status, again.when], ['MEASURED', 'WHILE_OPEN'], name);
    }
});

test('the reading from before the panel is kept while the page stays the same', () => {
    const page = createPage();
    page.open();
    page.stack.push(Object.assign(new FakeElement('div', { id: 'ynv-diagnostic-host' }), { rect: [0, 0, 412, 900] }));
    const kept = page.copy();
    assert.deepEqual([kept.when, kept.candidates[0].hits], ['BEFORE_PANEL', 'SELF']);
    page.window.emit('resize'); // a new measurement of the same page
    page.browser.runFrame();
    assert.equal(page.copy().when, 'BEFORE_PANEL');
});

test('a reading between two measurements counts once the page is confirmed, and only if it is the same', () => {
    const page = createPage();
    const pending = () => page.browser.mutate(page.root, { added: [new FakeElement('ytd-playlist-panel-renderer', { rect: null })] });
    pending();
    assert.equal(statusOf(page.open()), 'UNAVAILABLE:no-current-measurement');
    assert.equal(statusOf(page.copy()), 'UNAVAILABLE:no-current-measurement', 'not replaced by a worse one');
    page.browser.runFrame();
    assert.deepEqual([page.branding().status, page.branding().when], ['MEASURED', 'BEFORE_PANEL']);
    pending();
    page.open();
    page.root.attributes['video-id'] = 'BBBBBBBBBBB';
    page.browser.navigate(FIRST.replace(/A+$/, 'BBBBBBBBBBB'));
    page.browser.runFrame();
    assert.equal(statusOf(page.branding()), 'DISCARDED:page-changed');
});

test('reading adds no listener, observer, frame or timer, and writes nothing', () => {
    const page = createPage();
    const { browser } = page;
    const count = () => [browser.listenerCount(), browser.observers.mutation.size, browser.observers.resize.size, browser.frames.size,
        browser.timers.size, [...browser.observers.resize].reduce((sum, { targets }) => sum + targets.size, 0)];
    const before = count();
    // The fixture throws on every write to an element of the player.
    page.open();
    page.copy();
    assert.deepEqual(count(), before);
    assert.equal(page.branding().status, 'MEASURED');
});

test('the output stays small, holds no page data and does not push out what was there', () => {
    const page = createPage({ logos: [createLogo({ attributes: { role: SECRET } }), createLogo({ rect: [70, 20, 40.123, 40.123] })] });
    const without = page.collector.exportCompact('summary');
    page.open();
    const text = page.collector.exportCompact('summary');
    assert.ok(text.length - without.length <= 900, `${text.length - without.length}`);
    const [before, after] = [without, text].map((value) => JSON.parse(value));
    assert.deepEqual({ ...after, branding: undefined }, { ...before, branding: undefined });
    for (const all of [text, page.collector.exportText()]) assert.doesNotMatch(all, /SECRET|AAAAAAAAAAA|https?:|yt3|youtube\.com/);
    for (const limit of [LIMIT, 3000]) {
        const small = exportCompact(page.collector.exportReport(), 'summary', {}, limit);
        assert.ok(small.length <= limit);
        assert.equal(JSON.parse(small).branding.candidates.length, 2);
    }
});
