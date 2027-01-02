// The settings menu of the page and the slider of the volume under a finger, in the product
// as it is loaded. The page is synthetic: how it looks is judged in a browser, not here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, FakeElement } = require('./fixtures/fake-browser.js');
const { UPRIGHT, TURNED, createTouchPage } = require('./fixtures/touch-page.js');
const { POLICIES, TWO_COLUMNS_PX, AT_LEFT } = require('../src/settings-menu-policy.js');
const { MENU_CLASSES, MENU_PICTURES } = require('../src/youtube-adapter.js');

const NAMES = ['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider'];
const urlOf = (id) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;
const PHONE = { player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4], view: [923.4, 411.4] };

function open({ place = UPRIGHT, isFinger = true, missing, edit, before, isFullscreen = false } = {}) {
    const page = createTouchPage({});
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.input.isFinger = isFinger;
    page.arrange(place);
    before?.(page);
    const told = loadProduct(page.window, { missing, edit });
    const runtime = page.window.YouTubeNarrowViewRuntime;
    let measured = 0;
    const result = Object.assign(page, {
        told, runtime,
        mark: (name) => page.player.getAttribute(`data-ynv-${name}`),
        ours: () => page.marks().filter((name) => /^(menu-|volume-)/.test(name)).sort(),
        count: () => measured,
        opened() { const heard = page.menu.open(); page.wait(); return heard; },
        closed() { const heard = page.menu.close(); page.wait(); return heard; },
        change(overrides) { if (overrides) page.arrange(overrides); page.window.emit('resize'); page.wait(); },
        blockOf: (name) => runtime.getCurrent().eligibility[name].reason,
        failed: (name) => runtime.getStatus().features[name].failedVideos,
        visit(id) {
            page.browser.navigate(urlOf(id));
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            page.wait();
        }
    });
    runtime?.subscribe({ result() { measured += 1; } });
    if (isFullscreen) page.enter(place === UPRIGHT ? undefined : place);
    page.wait();
    return result;
}

test('upright a sheet, on its side two columns, and never both', () => {
    const session = open();
    assert.deepEqual(session.ours(), ['menu-close', 'menu-look', 'menu-order', 'menu-sheet', 'volume-slider']);
    assert.equal(session.mark('menu-order'), 'named');
    assert.equal(session.value('--ynv-menu-sheet-height'), '175.4px', 'nearly four items, and the button above it');
    assert.equal(session.blockOf('menuColumns'), 'not-landscape');
    session.change({ ...UPRIGHT, player: [0, 56, 411.4, 600] });
    assert.equal(session.value('--ynv-menu-sheet-height'), '544px', 'the row of the buttons is left above it');
    session.change({ ...UPRIGHT, player: [0, 56, 411.4, 200] });
    assert.equal(session.value('--ynv-menu-sheet-height'), '144px', 'never on the button');
    session.change(TURNED);
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-columns')], [null, 'page']);
    session.enter({ view: [923.4, 411.4], player: [0, 0, 923.4, 411.4], video: [0, 0, 923.4, 411.4] });
    session.wait();
    assert.equal(session.mark('menu-columns'), 'fullscreen');
    session.leave();
    session.wait();
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-columns')], ['page', null]);
    assert.deepEqual(session.told, []);
});

test('in fullscreen a sheet where the menu has no room beside its button', () => {
    const below = { ...UPRIGHT, player: [0, 0, 411.4, 231.4], video: [0, 0, 411.4, 231.4], chat: [0, 231.4, 411.4, 508.6] };
    const upright = open({ place: below, isFullscreen: true });
    assert.deepEqual([upright.mark('menu-sheet'), upright.mark('menu-columns'), upright.value('--ynv-menu-sheet-height')], ['fullscreen', null, '159.4px']);
    upright.opened();
    assert.deepEqual([upright.mark('menu-sheet'), upright.failed('menuSheet')], ['fullscreen', 0]);
    upright.closed();
    upright.change({ view: [600, 960], player: [0, 0, 600, 338], video: [0, 0, 600, 338], chat: [0, 338, 600, 622] });
    assert.equal(upright.mark('menu-sheet'), 'fullscreen', 'any phone held upright');
    const beside = (width, height = 411.4) => ({ view: [width + 300, height], player: [0, 0, width, height], video: [0, 0, width, height], chat: [width, 0, 300, height] });
    const session = open({ place: beside(300), isFullscreen: true });
    assert.deepEqual([session.mark('control-places'), session.mark('menu-sheet')], ['fullscreen', 'fullscreen']);
    session.change(beside(481.5));
    assert.equal(session.mark('menu-sheet'), 'fullscreen');
    session.change(beside(482));
    assert.deepEqual([session.mark('menu-sheet'), session.blockOf('menuSheet')], [null, 'room-beside-button']);
    // Without the button at the top the sheet would lie on it, and nothing could close the menu.
    session.change(beside(400, 290));
    assert.deepEqual([session.mark('control-places'), session.blockOf('menuSheet')], [null, 'controls-not-placed']);
    assert.deepEqual([session.told, upright.told], [[], []]);
});

test('two columns from 632 of the player that can be seen, not of the screen', () => {
    const inPlayer = (width, left = 0) => ({ view: [923.4, 411.4], player: [left, 0, width, 411.4], video: [left, 0, width, 411.4] });
    for (const [place, expected] of [[inPlayer(631), null], [inPlayer(632), 'page'], [inPlayer(633), 'page'],
        [inPlayer(923.4, 292), null], [inPlayer(923.4, 291), 'page'], [inPlayer(640, -17), null]]) {
        assert.equal(open({ place }).mark('menu-columns'), expected, JSON.stringify(place.player));
    }
    assert.equal(TWO_COLUMNS_PX, 632);
    const tablet = open({ place: { view: [800, 1280], player: [0, 0, 800, 450], video: [0, 0, 800, 450] } });
    assert.deepEqual([tablet.blockOf('menuColumns'), tablet.blockOf('menuSheet')], ['not-landscape', 'room-beside-button'], 'a tablet held upright: order and background alone');
    const small = open({ place: { view: [560, 320], player: [0, 0, 560, 315], video: [0, 0, 560, 315] } });
    assert.deepEqual([small.blockOf('menuColumns'), small.blockOf('menuSheet')], ['no-room', 'room-beside-button'], 'a small phone on its side');
    const upright = open();
    upright.enter({ view: [411.4, 840], player: [0, 0, 411.4, 840], video: [0, 304, 411.4, 231.4] });
    upright.wait();
    assert.deepEqual([upright.blockOf('menuColumns'), upright.blockOf('menuSheet')], ['not-landscape', 'policy-agreed'], 'fullscreen held upright');
});

test('with a mouse nothing is read and nothing is written, and the menu is not listened to', () => {
    const session = open({ isFinger: false });
    assert.deepEqual([session.ours(), session.player.writes, session.opened(), session.runtime.getCurrent().snapshot.touchControls.menu], [[], 0, 0, undefined]);
});

test('a closed menu costs nothing: no box and no item is looked at', () => {
    const session = open();
    const asked = [];
    const { querySelectorAll } = session.menu.popup;
    session.menu.popup.querySelectorAll = (...args) => { asked.push(args[0]); return querySelectorAll.apply(session.menu.popup, args); };
    session.menu.popup.getBoundingClientRect = () => { asked.push('box'); return { left: 0, top: 0, width: 0, height: 0 }; };
    const { menu } = session.runtime.getCurrent().snapshot.touchControls;
    assert.deepEqual({ ...menu }, { isOpen: false });
    session.change();
    session.enter();
    session.wait();
    assert.deepEqual(asked.filter((name) => name === 'box' || /menuitem|ytp-panel/.test(name)), []);
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size, session.wait()], [0, 0, 0], 'and nothing goes on');
});

test('it is looked at when it is opened, and not again while its marks and items are the same', () => {
    const session = open();
    const before = session.count();
    session.opened();
    const first = session.count() - before;
    assert.ok(first >= 1 && first <= 2, `${first}`);
    const { writes } = session.player;
    session.closed();
    for (let time = 0; time < 5; time += 1) { session.opened(); session.closed(); }
    assert.equal(session.count(), before + first, 'opened and closed five times more');
    session.menu.fill(['speed', 'quality']);
    session.opened();
    assert.ok(session.count() > before + first, 'with other items once more');
    assert.equal(session.player.writes, writes);
    session.closed();
});

test('opening it reads the menu alone, unless the page has moved meanwhile', () => {
    const session = open();
    session.opened();
    session.closed();
    session.menu.fill(['speed', 'quality']);
    let read = 0;
    const { getBoundingClientRect } = session.iframe ?? session.video;
    (session.iframe ?? session.video).getBoundingClientRect = function (...args) { read += 1; return getBoundingClientRect.apply(this, args); };
    const count = session.count();
    session.opened();
    assert.ok(session.count() > count, 'it was measured');
    assert.equal(read, 0, 'and nothing but the menu');
    session.closed();
    session.menu.fill(['quality', 'speed', 'sleep']);
    session.window.scrollY = 40; // nobody has been told of it yet
    session.opened();
    assert.ok(read > 0, 'all of it is read again');
    assert.equal(session.runtime.getCurrent().snapshot.scroll.y, 40);
});

test('another video takes nothing back: the marks say nothing about a video', () => {
    const session = open();
    const removed = [];
    const { removeAttribute } = session.player;
    session.player.removeAttribute = (name) => { removed.push(name); removeAttribute(name); };
    for (const id of ['B', 'C', 'A']) session.visit(id);
    assert.deepEqual(removed.filter((name) => /menu|volume/.test(name)), []);
    assert.deepEqual(session.ours(), ['menu-close', 'menu-look', 'menu-order', 'menu-sheet', 'volume-slider']);
});

test('without the quality, or with two of one kind, the plain reverse of the order; and back', () => {
    const session = open();
    for (const [names, expected] of [
        [session.menu.ITEMS.filter((name) => name !== 'quality'), 'reverse'],
        [[...session.menu.ITEMS, 'quality#2'], 'reverse'],
        [session.menu.ITEMS.filter((name) => !['subtitles', 'audio'].includes(name)), 'named'],
        [['other#1', ...session.menu.ITEMS, 'other#2'], 'named'],
        [session.menu.ITEMS, 'named']
    ]) {
        session.menu.fill(names);
        session.opened();
        assert.equal(session.mark('menu-order'), expected, names.join());
        session.closed();
    }
    assert.equal(session.failed('menuOrder'), 0);
});

test('what does not work is taken back alone: the others stay', () => {
    const cases = [
        ['menuOrder', UPRIGHT, (menu) => { menu.lost = 'sleep'; }, 'menu-order'],
        ['menuColumns', PHONE, (menu) => { menu.cut = 'speed'; }, 'menu-columns'],
        ['menuSheet', UPRIGHT, (menu) => { Object.defineProperty(menu.popup, 'rect', { get: () => (menu.isOpen ? [100, 20, 300, 120] : null) }); }, 'menu-sheet'],
        ['menuColumns', PHONE, (menu) => { Object.defineProperty(menu.popup, 'rect', { get: () => (menu.isOpen ? [100, 420, 560, 256] : null) }); }, 'menu-columns', 'menu-centre']
    ];
    for (const [name, place, harm, mark, ...alsoLost] of cases) {
        const session = open({ place });
        const before = session.ours();
        assert.ok(before.includes(mark), name);
        harm(session.menu);
        session.opened();
        assert.deepEqual(session.ours(), before.filter((other) => other !== mark && !alsoLost.includes(other)), name);
        session.closed();
        session.change();
        assert.equal(session.mark(mark), null, `${name} is not tried again in the same player`);
        assert.deepEqual(session.told, []);
    }
});

test('an item that is lost in the plain reverse is noticed too; while the page sets its controls aside nothing is judged', () => {
    const session = open();
    session.menu.fill(['volume', 'sleep', 'speed']);
    session.opened();
    assert.equal(session.mark('menu-order'), 'reverse');
    session.closed();
    session.menu.lost = 'sleep';
    session.setClass('ytp-fullscreen-grid-active', true);
    session.menu.fill(['volume', 'sleep']);
    session.opened();
    assert.deepEqual([session.mark('menu-order'), session.failed('menuOrder')], ['reverse', 0]);
    session.closed();
    session.setClass('ytp-fullscreen-grid-active', false);
    session.menu.fill(['volume', 'sleep', 'speed', 'boost']);
    session.opened();
    assert.deepEqual([session.mark('menu-order'), session.mark('menu-look')], [null, 'on']);
});

test('a menu with items for one column only is no failure of two', () => {
    const session = open({ place: PHONE });
    for (const names of [['speed', 'quality'], ['quality'], ['audio', 'subtitles', 'sleep', 'speed', 'quality'], session.menu.ITEMS]) {
        session.menu.fill(names);
        session.opened();
        assert.equal(session.mark('menu-columns'), 'page', names.join());
        session.closed();
    }
});

test('a style sheet that has no effect is noticed at the first opening', () => {
    const session = open({ place: PHONE });
    session.menu.isEffective = false;
    session.opened();
    assert.deepEqual(session.ours(), ['menu-close', 'menu-look', 'menu-outside', 'volume-slider']);
});

test('with a keyboard the order is that of the page, and no failure', () => {
    const session = open({ place: PHONE });
    session.setClass('ytp-probably-keyboard-focus', true);
    session.opened();
    assert.deepEqual(session.ours(), ['menu-centre', 'menu-close', 'menu-columns', 'menu-look', 'menu-order', 'menu-outside', 'volume-slider']);
});

test('a level below is not judged by the first one', () => {
    const session = open();
    session.menu.goBelow();
    session.menu.lost = 'quality';
    session.opened();
    assert.deepEqual(session.ours(), ['menu-close', 'menu-look', 'menu-order', 'menu-sheet', 'volume-slider']);
    assert.equal(session.runtime.getCurrent().snapshot.touchControls.menu.items, null);
});

test('turned while it is open: what does not fit goes at once, what is new waits until it is closed', () => {
    const session = open();
    session.opened();
    session.change(TURNED);
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-columns')], [null, null]);
    session.closed();
    assert.equal(session.mark('menu-columns'), 'page');
    session.opened();
    assert.equal(session.mark('menu-columns'), 'page');
    session.change(UPRIGHT);
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-columns')], [null, null]);
    session.closed();
    assert.equal(session.mark('menu-sheet'), 'page');
});

test('the slider is as long as there is room between its button and the seek bar', () => {
    const lengthIn = (height) => open({ place: { ...UPRIGHT, player: [0, 56, 411.4, height] } }).value('--ynv-volume-length');
    assert.deepEqual([200, 240, 500].map(lengthIn), ['64px', '104px', '120px']);
    // In fullscreen it ends above the button of the recommendations: 158 above the lower edge of the bar.
    for (const height of [314, 360, 411.4]) {
        const small = open();
        small.enter({ view: [923.4, height], player: [0, 0, 600, height], video: [0, 0, 600, height] });
        small.wait();
        const { player, controlBar } = small.runtime.getCurrent().snapshot.elements;
        const row = controlBar.rect.top + controlBar.rect.height - player.rect.top - 158;
        const length = Number.parseFloat(small.value('--ynv-volume-length'));
        assert.ok(60 + 28 + length <= row + 0.01 && length >= 56, `${height}: ${length} above ${row}`);
    }
    const session = open({ missing: ['src/control-places-policy.js'] });
    assert.equal(session.value('--ynv-volume-length'), '96px', 'in the row of the page it opens upwards as ever');
});

test('anywhere but in a sheet the menu is in the middle of the player that can be seen', () => {
    const boxOf = (session) => { const { box } = session.runtime.getCurrent().snapshot.touchControls.menu; return [box.left + box.width / 2, box.top + box.height / 2].map(Math.round); };
    const beside = { view: [923.4, 411.4], player: [0, 0, 600, 411.4], video: [0, 0, 600, 411.4], chat: [600, 0, 323.4, 411.4] };
    for (const [place, isFullscreen, expected] of [[PHONE, false, [462, 206]], [PHONE, true, [462, 206]], [beside, true, [300, 206]]]) {
        const session = open({ place, isFullscreen });
        session.opened();
        assert.deepEqual([session.mark('menu-centre'), boxOf(session), session.failed('menuCentre')], [isFullscreen ? 'fullscreen' : 'page', expected, 0]);
    }
    // Two columns are nearly as wide as this player: beside the button that closes them, not on it.
    const narrow = open({ place: { ...PHONE, player: [0, 0, 640, 360], video: [0, 0, 640, 360] } });
    narrow.opened();
    const { box } = narrow.runtime.getCurrent().snapshot.touchControls.menu;
    assert.deepEqual([box.left, box.left + box.width, narrow.failed('menuCentre')], [20, 580, 0]);
    // A page that puts it elsewhere: this alone is taken back.
    const other = open({ place: PHONE });
    other.menu.isOff = true;
    const before = other.ours();
    other.opened();
    assert.deepEqual(other.ours(), before.filter((name) => name !== 'menu-centre'));
});

test('in fullscreen the sheet is a box with room around it, away from the button that closes it', () => {
    const session = open({ place: { view: [600, 411.4], player: [0, 0, 300, 411.4], video: [0, 0, 300, 411.4], chat: [300, 0, 300, 411.4] }, isFullscreen: true });
    session.opened();
    const { box } = session.runtime.getCurrent().snapshot.touchControls.menu;
    assert.deepEqual([box.left, box.width, Math.round(box.top), Math.round(411.4 - box.top - box.height)], [8, 284, 64, 8]);
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-centre')], ['fullscreen', null]);
});

test('without its rules the menu is that of the page, and nothing else changes', () => {
    const session = open({ missing: ['src/settings-menu-policy.js'] });
    assert.deepEqual([session.ours(), session.told.length], [[], 9]);
    assert.ok(session.marks().includes('control-places'));
});

// --- the style sheet ---

const css = fs.readFileSync(path.join(__dirname, '../src/settings-menu.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.replace(/@keyframes[^{]*\{[^{}]*\{[^{}]*\}\s*\}/, '').replace(/@media[^{]*\{/, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .flatMap(([, selectors, body]) => selectors.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), body })));

test('every rule needs a finger and the mark of its feature', () => {
    assert.match(css, /@media \(pointer: coarse\) \{/);
    assert.ok(rules.length > 30);
    for (const { selector } of rules) {
        const marks = new Set(selector.match(/data-ynv-[a-z-]+/g));
        // What an item is for is told once, for the order and for the columns.
        if (/\.ytp-menuitem(:has|:is)\(/.test(selector) && marks.has('data-ynv-menu-columns')) marks.delete('data-ynv-menu-order');
        // The menu is beside the button only where the two are arranged.
        marks.delete('data-ynv-control-places');
        if (marks.has('data-ynv-menu-close')) marks.delete('data-ynv-menu-sheet');
        assert.equal(marks.size, 1, selector);
        assert.match(selector, /#movie_player/, selector);
    }
});

test('the order and the columns are for the first level, and not while a keyboard is used', () => {
    const named = rules.filter(({ selector, body }) => /data-ynv-menu-(order|columns)/.test(selector) && !/--ynv-menu-rank: \d/.test(body));
    assert.ok(named.length >= 20);
    for (const { selector } of named) {
        assert.ok(selector.includes(':not(.ytp-probably-keyboard-focus)'), selector);
        assert.ok(selector.includes('.ytp-panel:not(:has(> .ytp-panel-header))'), selector);
    }
    for (const { selector } of named.filter(({ selector }) => /menu-columns|menu-order="named"/.test(selector))) {
        assert.ok(selector.includes(MENU_PICTURES.quality), `not without the quality: ${selector}`);
    }
});

test('an item is known by the same in the style sheet and in the adapter, and has one place in each', () => {
    const nameOf = (selector) => Object.keys(MENU_CLASSES).find((name) => selector.endsWith(`:is(${MENU_CLASSES[name]})`)) ??
        Object.keys(MENU_PICTURES).find((name) => selector.endsWith(`:has(> .ytp-menuitem-icon path[d^="${MENU_PICTURES[name]}"])`));
    const wanted = ['quality', 'speed', 'subtitles', 'audio', 'sleep', 'volume', 'boost', 'cinematic'];
    const ranked = rules.filter(({ body }) => /--ynv-menu-rank: \d/.test(body)).map(({ selector, body }) =>
        ({ name: nameOf(selector), rank: Number(/--ynv-menu-rank: (\d+)/.exec(body)[1]), isAtLeft: /--ynv-menu-side: 1/.test(body), selector }));
    assert.deepEqual(ranked.sort((a, b) => b.rank - a.rank).map(({ name }) => name), wanted);
    assert.equal(new Set(ranked.map(({ rank }) => rank)).size, wanted.length);
    assert.deepEqual(ranked.filter(({ isAtLeft }) => isAtLeft).map(({ name }) => name), wanted.slice(0, 5));
    assert.deepEqual([...AT_LEFT], wanted.slice(0, 5));
    assert.ok(ranked.every(({ selector }) => selector.startsWith('#movie_player:is([data-ynv-menu-order="named"], [data-ynv-menu-columns]) .ytp-settings-menu ')));
    // Each of the two arrangements goes by it: from below, so the last comes first, and from above.
    const orders = rules.filter(({ body }) => /(^|[\s;])order:/.test(body)).map(({ selector, body }) => [/menu-(order|columns)/.exec(selector)[1], /order: ([^;]+);/.exec(body)[1]]);
    assert.deepEqual(orders, [['order', 'var(--ynv-menu-rank, 0)'], ['columns', 'calc(-1 * var(--ynv-menu-rank, 0))']]);
});

test('for the frame in which an item gets the focus it can be seen, so that nothing is scrolled', () => {
    assert.match(css, /@keyframes ynv-menu-focus \{\s*from \{ top: 0; bottom: 0; \}\s*\}/);
    const own = rules.filter(({ selector }) => selector.includes('menu-order'));
    assert.ok(own.some(({ selector, body }) => selector.endsWith('> .ytp-menuitem') && /position: sticky;/.test(body)));
    assert.ok(own.some(({ selector, body }) => selector.endsWith('> .ytp-menuitem:focus') && /animation: ynv-menu-focus 1ms/.test(body)));
    assert.doesNotMatch(css, /scroll-snap|scroll-behavior|scroll-margin/, 'and it can be scrolled as ever');
});

test('nothing is hidden, and the size of the menu is left to the page', () => {
    const isClosing = ({ selector }) => /data-ynv-menu-(outside|close)/.test(selector);
    for (const { selector, body } of rules.filter((rule) => !isClosing(rule))) {
        assert.doesNotMatch(body, /display:\s*none|visibility:|opacity:|pointer-events|touch-action|(?:^|\s)content:/, selector);
    }
    for (const { selector, body } of rules) {
        if (/\.ytp-settings-menu$/.test(selector)) assert.doesNotMatch(body, /height:/, selector);
    }
});

test('what closes it: only while it is open, only by a finger, and not over anything else', () => {
    const own = rules.filter(({ selector }) => selector.includes('data-ynv-menu-outside'));
    assert.equal(own.length, 2);
    for (const { selector } of own) {
        assert.ok(selector.includes(':not(.ytp-probably-keyboard-focus)') && selector.includes('.ytp-settings-button[aria-expanded="true"]'), selector);
    }
    const area = own.find(({ selector }) => selector.endsWith('::after')).body;
    assert.match(area, /position: absolute !important;/, 'the box of the player cuts it off');
    assert.match(area, /z-index: -1 !important;/, 'below every button of the page');
    // The page marks the quality at the same place: nothing of that is stretched.
    for (const name of ['background: none', 'box-shadow: none', 'animation: none', 'transform: none', 'border: 0']) assert.ok(area.includes(`${name} !important;`), name);
    const cross = rules.filter(({ selector }) => selector.includes('data-ynv-menu-close') && selector.includes('settings-button'));
    assert.ok(cross.length === 2 && cross.every(({ selector }) => selector.includes('[aria-expanded="true"]')));
    // The wheel itself is drawn otherwise: never hidden, nothing put on it, and in its place.
    for (const { selector, body } of cross) {
        assert.match(selector, /> svg\[viewBox="0 0 24 24"\]( > path)?$/);
        assert.doesNotMatch(body, /visibility|display|opacity|content|position|inset|top:|bottom:|width|height|margin|padding/, selector);
    }
    assert.match(cross[1].body, /d: path\("M[^"]+Z"\);/);
});

test('the sheet on the page leaves its button free, and a touch beside it to the page', () => {
    const session = open();
    assert.deepEqual([session.mark('menu-sheet'), session.mark('menu-outside'), session.blockOf('menuOutside')], ['page', null, 'sheet-on-page']);
    session.opened();
    const { closing, box } = session.runtime.getCurrent().snapshot.touchControls.menu;
    const button = session.player.querySelector('.ytp-settings-button').getBoundingClientRect();
    assert.deepEqual([closing.isShown, closing.isReached], [true, true]);
    assert.ok(button.top + button.height <= box.top + 1, `${button.top + button.height} ${box.top}`);
    assert.deepEqual([session.failed('menuClose'), session.failed('menuSheet')], [0, 0]);
    session.closed();
    // In fullscreen and on its side it is as before.
    session.change(TURNED);
    assert.equal(session.mark('menu-outside'), 'on');
});

test('a button that cannot be seen or touched is noticed: then the menu is not as wide as the player', () => {
    const cases = {
        'covered': (session) => { session.menu.isCovered = true; },
        'hidden': (session) => { session.player.querySelector('.ytp-settings-button').visible = false; },
        'faded with the bar': (session) => { const { getComputedStyle } = session.window; const bar = session.player.querySelector('.ytp-chrome-bottom');
            session.window.getComputedStyle = (element) => (element === bar && session.menu.isOpen ? { ...getComputedStyle(element), opacity: '0' } : getComputedStyle(element)); }
    };
    for (const [name, harm] of Object.entries(cases)) {
        const session = open();
        harm(session);
        session.opened();
        assert.deepEqual([session.mark('menu-close'), session.mark('menu-sheet'), session.mark('menu-look'), session.mark('control-places')], [null, null, 'on', 'page'], name);
        assert.deepEqual(session.told, [], name);
    }
    // Scrolled out of the screen it says nothing.
    const away = open();
    away.menu.isCovered = true;
    away.change({ ...UPRIGHT, player: [0, -300, 411.4, 231.4] });
    away.opened();
    assert.deepEqual([away.mark('menu-close'), away.mark('menu-sheet')], ['on', 'page']);
});

test('a place to touch that reaches too far is taken back alone', () => {
    const wide = open({ place: PHONE });
    const { document } = wide.browser;
    const button = wide.player.querySelector('.ytp-settings-button');
    const { elementsFromPoint } = document;
    document.elementsFromPoint = (x, y) => (wide.menu.isOpen ? [button] : elementsFromPoint.call(document, x, y));
    wide.opened();
    assert.deepEqual([wide.mark('menu-outside'), wide.mark('menu-close')], [null, 'on']);
    wide.closed();
    wide.change();
    assert.equal(wide.mark('menu-outside'), null, 'not tried again in this player');

    // A button that another extension has put into the player, under it.
    const shared = open({ place: PHONE });
    const other = new FakeElement('button', { rect: [70, 10, 40, 40] });
    const box = shared.player.append(new FakeElement('div', { id: 'someone-else', rect: [60, 0, 411, 100], children: [other] }));
    const own = shared.player.querySelector('.ytp-settings-button');
    const at = shared.browser.document.elementsFromPoint;
    shared.browser.document.elementsFromPoint = (x, y) => (!shared.menu.isOpen ? at.call(shared.browser.document, x, y)
        : x > 10 && x < 50 && y > 70 && y < 110 ? [own, other, box] : x > 800 ? [own] : [shared.player]);
    shared.opened();
    assert.deepEqual([shared.mark('menu-outside'), shared.mark('menu-close')], [null, 'on']);
    assert.deepEqual([wide.told, shared.told], [[], []]);
});

test('the rules are pure and complete', () => {
    assert.deepEqual(POLICIES.map(({ FEATURE }) => FEATURE), NAMES);
    assert.ok(POLICIES.every(({ isStanding }) => isStanding === true));
});
