// What becomes of the settings button takes nothing else with it: the picture, the panel and the
// main controls stay, on the page and in fullscreen, however often that is entered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeElement } = require('./fixtures/fake-browser.js');
const { openMoved } = require('./fixtures/moved-page.js');
const { insertAfter } = require('./fixtures/product-page.js');

const MENU = ['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider'];
const breakMenu = (names) => ({
    'src/settings-menu-policy.js': insertAfter('findBlock: (snapshot) =>', `${JSON.stringify(names)}.includes(FEATURE) ? (() => { throw new Error('SECRET'); })() :`)
});
const button = (page) => page.player.querySelector('.ytp-settings-button');

function checkRest(page, told = []) {
    for (let round = 0; round < 3; round += 1) {
        page.goFullscreen();
        page.again();
        const marks = page.marks();
        assert.ok(marks.includes('touch-controls') && marks.includes('control-places') && marks.includes('panel-buttons'), marks.join());
        assert.deepEqual([page.isFitted(), page.root.getAttribute('data-ynv-seek-across'), page.isMarked()], [true, 'active', true]);
        assert.ok(page.chat.rect[1] >= 600 && page.player.rect[2] < 601, 'the panel stays beside the player');
        page.goPage();
        assert.ok(page.marks().includes('touch-controls') && page.marks().includes('control-places'), page.marks().join());
    }
    assert.deepEqual([...new Set(page.told)].sort(), told.sort());
    assert.doesNotMatch(page.told.join(), /SECRET/);
}

test('without a fault', () => checkRest(openMoved()));

test('a settings button that is not shown, gone, or made anew by the page', () => {
    const hidden = openMoved();
    Object.defineProperty(button(hidden), 'rect', { get: () => null, configurable: true });
    checkRest(hidden);

    const gone = openMoved();
    const parent = button(gone).parentNode;
    const old = button(gone);
    old.detach();
    gone.browser.mutate(parent, { removed: [old] });
    gone.again();
    assert.deepEqual(gone.marks().filter((name) => name.startsWith('menu-')), []);
    assert.equal(gone.blockOf('menuClose'), 'no-settings-button');
    checkRest(gone);

    const anew = openMoved();
    const { parentNode } = button(anew);
    const before = button(anew);
    const next = new FakeElement('button', { classes: [...before.classes], attributes: { 'aria-expanded': 'false' } });
    Object.defineProperty(next, 'rect', { get: () => before.rect });
    before.detach();
    parentNode.append(next);
    anew.browser.mutate(parentNode, { added: [next], removed: [before] });
    checkRest(anew);
    assert.ok(anew.marks().includes('menu-close'), 'and the new one becomes a cross as well');
});

test('one part of the menu that fails, or all of them', () => {
    for (const names of [['menuOutside'], ['menuClose'], ['menuSheet'], MENU]) {
        checkRest(openMoved({ edit: breakMenu(names) }), names.map((name) => `YouTubeNarrowView: SUBSCRIBER_FAILED:policy:${name}`));
    }
    const page = openMoved({ edit: breakMenu(['menuOutside', 'menuClose']) });
    assert.ok(['menu-look', 'menu-order', 'menu-sheet'].every((name) => page.marks().includes(name)), page.marks().join());
});

test('a menu that is covered or not seen while it opens, on the page and in fullscreen', () => {
    for (const spoil of [(page) => { page.menu.isCovered = true; }, (page) => { button(page).computed = { ...button(page).computed, opacity: '0' }; }]) {
        const page = openMoved();
        spoil(page);
        page.menu.open();
        page.wait();
        assert.equal(page.marks().includes('menu-close'), false, 'it does not stay as a cross that nobody can use');
        assert.equal(page.marks().includes('menu-sheet'), false);
        page.menu.close();
        page.wait();
        checkRest(page);
    }
});
