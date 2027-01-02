// The controls of the player under a finger, in the product as it is loaded. The page is
// synthetic: what the style sheet looks like is judged in a browser, not here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProduct } = require('./fixtures/product-page.js');
const { allowWrites, FakeElement } = require('./fixtures/fake-browser.js');
const { UPRIGHT, TURNED, FOLDED, createTouchPage } = require('./fixtures/touch-page.js');
const { POLICIES, findBlock } = require('../src/touch-controls-policy.js');

const MARKS = ['touch-controls', 'open-controls', 'button-hints', 'theatre-button', 'expand-button'];
const ANYWHERE = MARKS.filter((name) => name !== 'theatre-button');
const policyOf = (name) => POLICIES.find(({ FEATURE }) => FEATURE === name);
const urlOf = (id) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;

function open({ place = UPRIGHT, isFinger = true, missing, before, controls } = {}) {
    const page = createTouchPage({ controls });
    page.lifecycle.destroy();
    [page.root, ...page.root.querySelectorAll('*')].filter((element) => !Object.hasOwn(element, 'setAttribute')).forEach(allowWrites);
    page.arrange(place);
    page.input.isFinger = isFinger;
    before?.(page);
    const told = loadProduct(page.window, { missing });
    page.wait();
    const runtime = page.window.YouTubeNarrowViewRuntime;
    return Object.assign(page, {
        told, runtime,
        ours: () => page.marks().filter((name) => MARKS.includes(name)),
        change(overrides) {
            if (overrides) page.arrange(overrides);
            page.window.emit('resize');
            page.wait();
        },
        blockOf: (name) => runtime.getCurrent().eligibility[name].reason,
        visit(id) {
            page.browser.navigate(urlOf(id));
            page.root.attributes['video-id'] = id.repeat(11);
            page.window.emit('resize');
            page.wait();
        }
    });
}

test('with a mouse, or where it cannot be told, nothing is read and nothing is written', () => {
    for (const before of [undefined, (page) => { delete page.window.matchMedia; }]) {
        const session = open({ isFinger: false, before });
        const { snapshot } = session.runtime.getCurrent();
        assert.deepEqual([session.marks(), session.player.writes, { ...snapshot.touchControls }], [[], 0, { status: 'MEASURED', isTouch: false }]);
        assert.equal(snapshot.elements.controlBar, undefined, 'the bar is not looked for either');
        assert.equal(session.blockOf('touchControls'), 'no-touch-input');
        session.enter();
        session.wait();
        assert.deepEqual([session.ours(), session.player.writes], [[], 0]);
    }
});

test('a phone held upright: all of them, and the height for what is at the upper edge', () => {
    const session = open();
    assert.deepEqual(session.ours(), MARKS);
    assert.equal(session.value('--ynv-player-height'), '231.4px');
    assert.deepEqual([session.browser.timers.size, session.browser.frames.size, session.wait()], [0, 0, 0]);
    const { writes } = session.player;
    session.change();
    assert.equal(session.player.writes, writes);
    session.change({ ...UPRIGHT, player: [0, 56, 411.4, 240] });
    assert.equal(session.value('--ynv-player-height'), '240px');
});

test('the button that unfolds the rest is there only while something would come', () => {
    const session = open();
    const isGone = () => session.ours().includes('expand-button');
    assert.equal(isGone(), true, 'nothing');
    const right = session.player.querySelector('.ytp-right-controls');
    const add = (name, style) => {
        const button = right.append(new FakeElement('button', { classes: ['ytp-button', name], attributes: style ? { style } : {} }));
        session.browser.mutate(right, { added: [button] });
        session.wait();
        return button;
    };
    const autoplay = add('ytp-autonav-toggle', 'display: none;');
    assert.equal(isGone(), true, 'what the page does not offer does not count');
    session.browser.changeAttribute(autoplay, 'style', '');
    session.wait();
    assert.deepEqual([isGone(), session.player.getAttribute('data-ynv-expand-button')], [true, 'autoplay'], 'alone it is there itself');
    const cast = add('ytp-remote-button');
    assert.deepEqual([isGone(), session.blockOf('expandButton')], [false, 'something-to-unfold'], 'with another one both are unfolded');
    session.browser.changeAttribute(cast, 'style', 'display: none;');
    session.wait();
    assert.equal(session.player.getAttribute('data-ynv-expand-button'), 'autoplay');
    session.browser.changeAttribute(cast, 'style', 'display: none;');
    session.browser.changeAttribute(autoplay, 'style', 'display: none;');
    session.wait();
    assert.equal(isGone(), true);
    add('ytp-size-button');
    assert.equal(isGone(), true, 'the theatre mode is shown or hidden by itself');
    add('ytp-something-new');
    session.change();
    assert.equal(isGone(), false, 'what is not known counts');
    assert.deepEqual(session.told, []);
});

test('on its side and in fullscreen the theatre mode is left to the page', () => {
    const session = open({ place: TURNED });
    assert.deepEqual([session.ours(), session.blockOf('theatreButton')], [ANYWHERE, 'not-upright']);
    session.change({ ...TURNED, view: [800, 1280] });
    assert.equal(session.blockOf('theatreButton'), 'nothing-folded', 'a tablet has room for it');
});

test('into fullscreen and back, through videos and turns: the marks stay, and are not written again', () => {
    const session = open();
    const seen = [];
    let isOther = false; // another video takes everything back, as for all corrections
    const { removeAttribute } = session.player;
    session.player.removeAttribute = (name) => { if (!isOther) seen.push(name); removeAttribute(name); };
    for (let count = 0; count < 3; count += 1) {
        session.enter();
        session.wait();
        assert.deepEqual(session.ours(), ANYWHERE);
        session.leave();
        session.wait();
        assert.deepEqual(session.ours().sort(), [...MARKS].sort());
        isOther = true;
        session.visit('BC'[count % 2]);
        isOther = false;
        session.change(TURNED);
        session.change(UPRIGHT);
        assert.deepEqual(session.ours().sort(), [...MARKS].sort());
    }
    // These differ between upright and on its side, or between a page and fullscreen.
    const TURNING = ['data-ynv-control-places', 'data-ynv-panel-buttons', 'data-ynv-menu-columns', 'data-ynv-menu-sheet', 'data-ynv-menu-centre', 'data-ynv-menu-outside', '--ynv-menu-centre-x', '--ynv-menu-centre-y', '--ynv-menu-centre-start', '--ynv-menu-centre-end', '--ynv-menu-columns-height', '--ynv-menu-sheet-height'];
    assert.deepEqual([...new Set(seen)].filter((name) => !TURNING.includes(name)), ['data-ynv-theatre-button'], 'what others go by never comes and goes');
    assert.deepEqual(session.told, []);
});

test('what others go by is observed in fullscreen only, where they are', () => {
    const session = open();
    const tell = () => session.browser.changeAttribute(session.player, 'data-ynv-touch-controls', 'on');
    assert.equal(tell(), 0);
    session.enter();
    session.wait();
    assert.equal(tell(), 1);
    session.wait();
    session.leave();
    session.wait();
    assert.equal(tell(), 0);
});

test('an unknown look or a player that is too small stays as the page has it, and is taken up later', () => {
    const session = open({ before: (page) => page.setClass('ytp-delhi-modern', false) });
    assert.deepEqual([session.marks(), session.blockOf('touchControls')], [[], 'unknown-look']);
    session.setClass('ytp-delhi-modern', true);
    session.change();
    assert.deepEqual(session.ours(), MARKS);
    session.change({ ...UPRIGHT, player: [0, 56, 319, 180] });
    assert.deepEqual([session.ours(), session.blockOf('openControls')], [[], 'player-too-small']);
    session.change({ ...UPRIGHT, player: [0, 56, 411.4, 159] });
    assert.deepEqual(session.ours(), []);
    session.change();
    session.change(UPRIGHT);
    assert.deepEqual(session.ours(), MARKS);
});

test('without the buttons it goes by, nothing; when they come, all', () => {
    let play = null;
    const session = open({ before: (page) => { play = page.player.querySelector('.ytp-play-button'); play.classes = ['ytp-button']; } });
    const { snapshot, capabilities } = session.runtime.getCurrent();
    assert.deepEqual([snapshot.touchControls.status, [...snapshot.touchControls.missing], capabilities.touchControls.state], ['MISSING', ['play'], 'UNSUPPORTED']);
    assert.deepEqual(session.ours(), []);
    play.classes.push('ytp-play-button');
    session.change();
    assert.deepEqual(session.ours(), MARKS);
});

test('from a finger to a mouse and back', () => {
    const session = open();
    session.input.isFinger = false;
    session.change();
    assert.deepEqual([session.marks(), session.value('--ynv-player-height')], [[], '']);
    session.input.isFinger = true;
    session.change();
    assert.deepEqual(session.ours(), MARKS);
});

test('while the page shows an advertisement or the end of the video nothing is judged by it', () => {
    for (const name of ['ad-showing', 'ended-mode', 'ytp-player-minimized']) {
        const session = open();
        session.setClass(name, true);
        session.input.isEffective = false;
        session.visit('B');
        assert.deepEqual(session.ours().sort(), [...MARKS].sort(), name);
        session.setClass(name, false);
        session.input.isEffective = true;
        session.change();
        assert.deepEqual(session.ours().sort(), [...MARKS].sort(), name);
    }
});

test('without effect: those that can tell give up, not forever tried, and the way out of fullscreen is still corrected', () => {
    const session = open({ before: (page) => { page.input.isEffective = false; } });
    for (let count = 0; count < 4; count += 1) session.change();
    assert.deepEqual(session.ours(), ['button-hints', 'theatre-button', 'expand-button'], 'the last one has no rule without the second');
    const { writes } = session.player;
    session.change();
    assert.equal(session.player.writes, writes);
    session.enter();
    session.wait();
    assert.deepEqual(['subtitles', 'settings', 'exit'].map(session.buttons.isReachable), [true, true, true]);
    assert.equal(session.isApplied(), true, 'the picture');
});

test('one mark that cannot be written costs that feature only', () => {
    for (const [index, name] of ['touchControls', 'openControls', 'buttonHints', 'theatreButton'].entries()) {
        const session = open({
            before({ player }) {
                const { setAttribute } = player;
                player.setAttribute = (mark, value) => {
                    if (mark === `data-ynv-${MARKS[index]}`) throw new Error('injected');
                    setAttribute(mark, value);
                };
            }
        });
        ['B', 'C', 'D'].forEach(session.visit);
        const { features } = session.runtime.getStatus();
        assert.deepEqual(session.ours().sort(), MARKS.filter((_, other) => other !== index).sort(), name);
        assert.equal(features[name].state, 'RETIRED');
        assert.ok(Object.entries(features).every(([other, { state }]) => other === name || state === 'CONNECTED'), name);
        if (name === 'openControls') assert.equal(session.value('--ynv-player-height'), '', 'its value neither');
    }
});

test('gone at once with the page, and nothing of it stays', () => {
    const session = open();
    session.browser.navigate('https://www.youtube.com/');
    assert.deepEqual([session.marks(), session.player.attributes.style ?? ''], [[], '']);
});

// --- the rules ---

const box = (left, top, width, height) => ({ rect: { left, top, width, height } });
const snapshotOf = ({ player = box(0, 56, 411, 231), view = [411, 740], fullscreen = 'NONE', ...touch } = {}) => ({
    identity: { rootKey: 1 }, clientViewport: { width: view[0], height: view[1] }, fullscreen: { state: fullscreen },
    elements: { player, controlBar: box(12, 215, 387, 72) },
    touchControls: { isTouch: true, isKnown: true, isFolded: true, isSetAside: false, play: { width: 48, height: 48 }, isFullscreenShown: true, ...touch }
});

test('rules: the limits', () => {
    assert.equal(findBlock(snapshotOf({ player: box(0, 56, 320, 160) })), null);
    assert.equal(findBlock(snapshotOf({ player: box(0, 56, 319, 160) })), 'player-too-small');
    assert.equal(findBlock(snapshotOf({ player: box(0, 56, 320, 159) })), 'player-too-small');
    // On its side in fullscreen a phone 600 wide leaves 300 beside a panel.
    assert.equal(findBlock(snapshotOf({ fullscreen: 'DOCUMENT', player: box(0, 0, 300, 360) })), null);
    assert.equal(findBlock(snapshotOf({ fullscreen: 'DOCUMENT', player: box(0, 0, 299, 360) })), 'player-too-small');
    const [touch, opened, hints, theatre] = ['touchControls', 'openControls', 'buttonHints', 'theatreButton'].map(policyOf);
    assert.equal(touch.findFailure(snapshotOf({ play: { width: 46.5, height: 48 } })), null, 'rounding');
    assert.equal(touch.findFailure(snapshotOf({ play: { width: 48, height: 46 } })), 'not-effective');
    assert.equal(touch.findFailure(snapshotOf({ play: { width: 0, height: 0 } })), null, 'hidden by the page');
    assert.equal(opened.findFailure(snapshotOf({ isFullscreenShown: false })), 'not-effective');
    assert.equal(opened.findFailure(snapshotOf({ isFullscreenShown: false, isFolded: false })), null, 'nothing is folded');
    for (const policy of [touch, opened]) assert.equal(policy.findFailure(snapshotOf({ isSetAside: true, isFullscreenShown: false, play: { width: 1, height: 1 } })), null);
    assert.equal(hints.findFailure(snapshotOf()), null);
    assert.equal(theatre.findBlock(snapshotOf()), null);
    assert.equal(theatre.findBlock(snapshotOf({ view: [740, 740] })), 'not-upright');
    assert.equal(theatre.findBlock(snapshotOf({ fullscreen: 'DOCUMENT' })), 'not-upright');
    assert.equal(theatre.findBlock(snapshotOf({ isFolded: false })), null, 'a phone, whether the page has folded it or not');
    assert.equal(theatre.findBlock(snapshotOf({ isFolded: false, view: [721.9, 1100] })), null);
    assert.equal(theatre.findBlock(snapshotOf({ isFolded: false, view: [722, 1100] })), 'nothing-folded');
    const values = opened.plan(snapshotOf());
    assert.equal(values.height, 231);
    assert.equal(opened.plan(snapshotOf({ player: box(0, 55.6, 411, 231) }), values), values, 'half a pixel');
    // Which video it is does not matter, what is shown of the player does.
    assert.notEqual(touch.describeSituation(snapshotOf()), touch.describeSituation(snapshotOf({ isFolded: false })));
    assert.equal(typeof touch.describeSituation({ ...snapshotOf(), elements: {}, touchControls: undefined }), 'string');
});

test('the explanations: the page has the mark while the player has it, and nothing else', () => {
    const session = open();
    const marksOf = ({ attributes }) => Object.keys(attributes).filter((name) => name.startsWith('data-ynv-'));
    const ofPage = () => marksOf(session.document);
    assert.deepEqual(ofPage(), ['data-ynv-button-hints']);
    session.visit('B');
    assert.deepEqual([ofPage(), session.document.writes], [['data-ynv-button-hints'], 1], 'it stays for the next video');
    session.input.isFinger = false;
    session.change();
    assert.deepEqual([ofPage(), session.ours()], [[], []]);
    assert.deepEqual(marksOf(open({ isFinger: false }).document), []);
    assert.deepEqual(marksOf(open({ missing: 'src/touch-controls-policy.js' }).document), []);
});

test('the style sheet: only under a finger, only what is marked, and never what the page seeks by', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/touch-controls.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const media = [...css.matchAll(/@media ([^{]+)\{/g)].map(([, query]) => query.trim());
    assert.deepEqual(media, ['(pointer: coarse)', '(pointer: coarse) and (any-hover: none)', '(pointer: coarse) and (max-width: 721.98px) and (orientation: portrait)', '(pointer: coarse) and (orientation: portrait)']);
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*:[^{}]*)\}/g)].map(([, selector, body]) => [selector.replace(/@media[^{]*\{/, '').trim(), body]);
    assert.ok(rules.length > 15);
    const OF_PAGE = ':root:fullscreen[data-ynv-button-hints] ytd-app:hover yt-tooltip[aria-hidden="true"] > :is(.ytTooltipContainerPlayerTooltipContent, .ytTooltipContainerPlayerTooltipContentBlurred)';
    for (const [selector, body] of rules.filter(([selector]) => selector !== OF_PAGE)) {
        const parts = selector.split(/,(?![^(]*\))/).map((part) => part.trim());
        for (const part of parts) assert.match(part, /#movie_player(\[data-ynv-(touch-controls|open-controls|button-hints|theatre-button)\]|:is\(\[data-ynv-open-controls\], \[data-ynv-control-places\]\))/, part);
        // The page turns a touch into a time by the width of the bar.
        if (/progress-bar|chrome-bottom$/.test(selector)) assert.doesNotMatch(body, /width|left|right|margin|padding|transform|scale/, selector);
        assert.doesNotMatch(selector.replaceAll('.ytp-text-detail.ytp-preview:not(', ':not('), /ytp-ad-|caption|ytp-preview(?!\))|:not\(\.ytp-tooltip\)/, selector);
    }
    const hidden = rules.filter(([, body]) => /display: none|visibility: hidden/.test(body)).map(([selector]) => selector);
    // The page's own box for the buttons of the video, which is not in the player: only where
    // nothing can point without touching, and when the page has been touched.
    assert.equal(hidden.splice(3, 1)[0], OF_PAGE);
    assert.match(css, /@media \(pointer: coarse\) and \(any-hover: none\) \{[^@]*yt-tooltip/);
    assert.equal(rules.filter(([selector]) => selector.includes('yt-tooltip')).length, 1);
    assert.equal(hidden.length, 4, 'a button that unfolds nothing, an explanation twice, and the theatre mode while it is off');
    const unfolding = hidden.shift();
    assert.match(unfolding, /^:root .*\[data-ynv-open-controls\]\[data-ynv-expand-button\]\.ytp-xsmall-width-mode .*\.ytp-expand-right-bottom-section-button$/);
    assert.match(hidden[2], /:is\(\[default-layout\], \[is-single-column\]\):not\(\[theater\]\):not\(\[fixed-panels\]\)/);
    // An explanation: what the page hides from assistive technology within its box, by no word of
    // it. Never what belongs to the seek bar, and nothing for who uses a keyboard.
    const [touched, next, always] = [...hidden[0].split(/,\r?\n/).map((part) => part.trim()), hidden[1]];
    const TEXT = '.ytp-tooltip:not(.ytp-preview):not(.ytp-tooltip-progress-bar-style) > .ytp-tooltip-text-wrapper[aria-hidden="true"]';
    const player = '#movie_player[data-ynv-button-hints].ytp-delhi-modern';
    assert.equal(touched, `${player}:is(.ytp-touch-mode, .ytp-autohide):not(.ytp-probably-keyboard-focus) ${TEXT}`);
    assert.equal(always, `${player}:not(.ytp-probably-keyboard-focus) ${TEXT}`);
    // The next video stays while its button is shown.
    assert.equal(next, `${player}.ytp-autohide:not(.ytp-probably-keyboard-focus) .ytp-tooltip.ytp-text-detail.ytp-preview:not(.ytp-tooltip-progress-bar-style)`);
    assert.doesNotMatch(`${touched}${next}${always}`, /:has\(|title|lang|data-tooltip/);
    assert.equal(FOLDED, 'ytp-xsmall-width-mode');
    assert.ok(css.includes(`.${FOLDED}`));
});
