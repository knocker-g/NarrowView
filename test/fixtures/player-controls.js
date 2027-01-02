// The controls of a fullscreen player as the page makes them in a phone browser, and as
// src/fullscreen-controls.css and src/fullscreen-grid.css change them. The numbers are
// those of a real device where it says so; the rest follows the public style sheet.
const { FakeElement } = require('./fake-browser.js');

const BAR = Object.freeze({ inset: 12, rowHeight: 48, height: 58 });
// device: the right group is 152 wide with subtitles at 764, settings at 812 and the way
// out at 860, in a bar of 900.
const RIGHT_WIDTH = 152;
const BUTTONS = Object.freeze({ subtitles: 4, settings: 52, exit: 100 });
const WIDTHS = Object.freeze({ previous: 48, play: 48, next: 48, mute: 48, time: 100 });
const GAP = 4; // on both sides of each part
const CLASSES = Object.freeze({
    previous: 'ytp-prev-button', play: 'ytp-play-button', next: 'ytp-next-button', mute: 'ytp-mute-button',
    subtitles: 'ytp-subtitles-button', settings: 'ytp-settings-button', exit: 'ytp-fullscreen-button'
});

// left: the parts of the left side. chapter: the width of a title that gives way.
function addControls({ player, document, view }, { left = ['play', 'mute', 'time'], time = WIDTHS.time, chapter = 0, isEffective = true } = {}) {
    // barWidth: as the page has left it, when it has not followed the size of the player.
    const state = { left, time, chapter, isEffective, above: null, hasGrid: true, barWidth: null };
    const make = (parent, className, getBox) => {
        const element = new FakeElement('div', { classes: className ? [className] : [] });
        Object.defineProperty(element, 'rect', {
            get: () => { const box = getBox(); return box && [box.top, box.left, box.width, box.height]; }
        });
        parent.append(element);
        return element;
    };
    const base = () => { const [top, start, width, height] = player.rect; return { top, left: start, width, height }; };
    const isOn = (element, name) => {
        const isFullscreen = document.fullscreenElement === document && document.clientWidth > document.clientHeight;
        return state.isEffective && isFullscreen ? element.getAttribute(name) : null;
    };
    const value = (element, name) => Number.parseFloat(element.style.getPropertyValue(name));

    const barBox = () => ({
        left: base().left + BAR.inset, top: base().top + base().height - BAR.height, height: BAR.height,
        // The width of the window, not that of the player.
        width: state.barWidth ?? (document.fullscreenElement ? Math.floor(view().width) : base().width) - 2 * BAR.inset + 1
    });
    const rowBox = () => {
        const { left, top, width } = barBox();
        const own = isOn(row, 'data-ynv-fullscreen-controls') ? value(row, '--ynv-controls-width') : width;
        return { left, top: top + BAR.height - BAR.rowHeight, width: own, height: BAR.rowHeight };
    };
    const mark = () => isOn(row, 'data-ynv-fullscreen-controls') ?? '';
    const button = () => (mark().includes('narrow') ? value(row, '--ynv-controls-button') : 48);
    const rightWidth = () => RIGHT_WIDTH - 3 * (48 - button());
    const leftBox = () => ({ ...rowBox(), width: rowBox().width - rightWidth() });
    const rightBox = () => ({ ...rowBox(), left: rowBox().left + rowBox().width - rightWidth(), width: rightWidth() });
    const partBox = (name) => () => {
        const index = state.left.indexOf(name);
        if (index < 0) return null;
        const gap = mark().includes('tight') ? 0 : GAP;
        const width = (part) => (part !== 'time' ? button() : mark().includes('narrow') ? state.time - 24 : state.time);
        const start = state.left.slice(0, index).reduce((sum, part) => sum + width(part) + 2 * gap, gap);
        return { ...rowBox(), left: rowBox().left + start, width: width(name) };
    };

    const bar = make(player, 'ytp-chrome-bottom', barBox);
    const seekBar = make(bar, 'ytp-progress-bar-container', () => ({ ...barBox(), height: 5 }));
    const row = make(bar, 'ytp-chrome-controls', rowBox);
    const leftControls = make(row, 'ytp-left-controls', leftBox);
    for (const name of ['previous', 'play', 'next', 'mute']) {
        make(leftControls, 'ytp-button', partBox(name)).classes.push(CLASSES[name]);
    }
    const timeDisplay = make(leftControls, 'ytp-time-display', partBox('time'));
    const timeBox = make(timeDisplay, 'ytp-time-wrapper', partBox('time'));
    // The box around it has a margin of 16 inside at each end.
    const timeText = make(timeBox, 'ytp-time-contents', () => {
        const box = partBox('time')();
        return box && { ...box, left: box.left + (box.width - state.time + 32) / 2, width: state.time - 32 };
    });
    Object.defineProperty(timeText, 'scrollWidth', { get: () => state.time - 32 });
    make(leftControls, 'ytp-chapter-title', () => {
        if (!state.chapter) return null;
        const last = partBox(state.left.at(-1))();
        const from = last.left + last.width + 2 * GAP;
        return { ...rowBox(), left: from, width: Math.max(0, Math.min(state.chapter, leftBox().left + leftBox().width - from)) };
    });
    const rightControls = make(row, 'ytp-right-controls', rightBox);
    ['subtitles', 'settings', 'exit'].forEach((name, index) => {
        make(rightControls, 'ytp-button', () => ({ ...rightBox(), left: rightBox().left + 4 + index * button(), width: button() })).classes.push(CLASSES[name]);
    });
    make(player, 'ytp-volume-popover', () => state.above);
    const gridButtons = make(player, 'ytp-fullscreen-grid-buttons-container', () => {
        if (!state.hasGrid) return null;
        // The style sheet has a rule for each way that the screen is held.
        const isMoved = state.isEffective && document.fullscreenElement === document &&
            gridButtons.getAttribute('data-ynv-fullscreen-grid') === (document.clientWidth > document.clientHeight ? 'raised' : 'upright');
        const [x, y] = isMoved ? [value(gridButtons, '--ynv-grid-x'), value(gridButtons, '--ynv-grid-y')] : [0, 0];
        return { left: base().left + base().width / 2 - 24 + x, top: barBox().top + BAR.height - BAR.rowHeight + y, width: 48, height: 48 };
    });
    const gridButton = make(gridButtons, 'ytp-button', () => {
        const box = gridButtons.rect;
        return box && { top: box[0], left: box[1], width: box[2], height: box[3] };
    });

    const read = (element) => element.rect && { top: element.rect[0], left: element.rect[1], width: element.rect[2], height: element.rect[3] };
    const parts = () => [...leftControls.children].filter(({ rect }) => rect?.[2] > 0).map(read);
    const meets = (a, b) => a.left < b.left + b.width - 1 && a.left + a.width - 1 > b.left && a.top < b.top + b.height - 1 && a.top + a.height - 1 > b.top;
    return {
        state, bar, seekBar, timeDisplay, controlRow: row, leftControls, rightControls, gridButtons, gridButton, read, parts,
        elements: [bar, row, leftControls, rightControls, gridButtons, gridButton, ...leftControls.children],
        // Whether a touch on the middle of it arrives: it is cut off at the edge of the player.
        isReachable: (name) => {
            const x = read(rightControls).left + BUTTONS[name] + 24;
            return x < base().left + base().width;
        },
        // How far a finger still means the seek bar, above the upper edge of the bar.
        isOnSeekBar: () => gridButton.rect && read(gridButton).top < barBox().top && read(gridButton).top + 48 > barBox().top - 29,
        isRowInPlayer: () => read(rightControls).left + rightWidth() <= base().left + base().width + 0.5,
        hasOverlap: () => {
            const all = [...parts(), read(rightControls), ...(gridButton.rect ? [read(gridButton)] : [])];
            return all.some((a, index) => all.slice(index + 1).some((b) => meets(a, b)));
        }
    };
}

module.exports = { addControls, BUTTONS, RIGHT_WIDTH };
