// A synthetic fullscreen watch page that reacts to the correction: it applies
// the rule of src/fullscreen-video.css and reports size changes, so feedback
// loops become visible. Rects marked "device" were measured on a real device.
const { createLedger } = require('../../src/mutation-ledger.js');
const { createMutationController } = require('../../src/mutation-controller.js');
const { createFullscreenVideo } = require('../../src/fullscreen-video.js');
const policy = require('../../src/fullscreen-video-policy.js');
const { addChatPanel } = require('./chat-panel.js');
const { addControls } = require('./player-controls.js');
const { watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fake-browser.js');

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';

// [left, top, width, height], as in the measurements
const DEVICE = Object.freeze({
    view: [923.4, 411.4],
    player: [0, 36, 521.4, 411.4],
    video: [96, 36, 732, 412],
    chat: [521.4, 60, 402, 596],
    intrinsic: [854, 480],
    candidate: [0, 95.2, 521.4, 293.1]
});
const place = (element, box) => element.place(box && [box[1], box[0], box[2], box[3]]);

// controls: options of player-controls.js, for a player with its buttons.
// panel: options of chat-panel.js, for a chat in the box that the page has for it.
function createFullscreenPage({ probe = null, isEffective = true, connect = true, narrowMaxWidthPx, controls = null, panel = null } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: A, root });
    const { window, document } = browser;
    const find = (selector) => root.querySelector(selector);
    const [player, chat, iframe, details] =
        ['#movie_player', 'ytd-live-chat-frame', 'iframe', 'ytd-watch-metadata'].map(find);
    const video = allowWrites(find('video'));
    const chatPanel = panel && addChatPanel({ root, player, chat, iframe, document }, panel);
    const buttons = controls && addControls({ player, document, view: () => ({ width: document.clientWidth }) }, controls);
    const page = { offset: [0, 0], size: [412, 232], isEffective, onLayout: null };
    [video.videoWidth, video.videoHeight] = DEVICE.intrinsic;

    // The stylesheet rule and its result.
    const readFit = () => {
        const isActive = page.isEffective && video.getAttribute('data-ynv-fullscreen-fit') === 'active' &&
            document.fullscreenElement === document && document.clientWidth > document.clientHeight;
        return isActive ? ['left', 'top', 'width', 'height']
            .map((name) => Number.parseFloat(video.style.getPropertyValue(`--ynv-fit-${name}`))) : null;
    };
    const layout = () => {
        const [left, top, width, height] = readFit() ?? [...page.offset, ...page.size];
        return { left, top, width, height };
    };
    Object.defineProperties(video, {
        clientWidth: { get: () => Math.round(layout().width) },
        clientHeight: { get: () => Math.round(layout().height) },
        computed: {
            get: () => ({
                objectFit: 'contain', objectPosition: '50% 50%', position: page.position ?? 'absolute',
                left: `${layout().left}px`, top: `${layout().top}px`
            })
        }
    });
    video.getBoundingClientRect = () => {
        const { left, top, width, height } = layout();
        return { left: player.rect[1] + left, top: player.rect[0] + top, width, height };
    };

    const events = [];
    const outcomes = [];
    const { lifecycle, adapter } = createConnectedRuntime(browser, {
        narrowMaxWidthPx, policies: connect ? { [policy.FEATURE]: policy.findBlock } : {}
    });
    const controller = createMutationController({
        lifecycle, adapter, createLedger, probe: (_, detail) => outcomes.push(detail.state)
    });
    const feature = createFullscreenVideo({
        window, lifecycle, adapter, controller, policy,
        probe: (name, detail) => { events.push(`${detail.state}:${detail.reason}`); probe?.(name, detail); }
    });

    const sized = [player, video, chat, ...(chatPanel ? [chatPanel.panel, chatPanel.playlist, chatPanel.info] : []), ...(buttons?.elements ?? [])];
    const sizeOf = (element) => {
        if (!element.rect) return null;
        const { width, height } = element.getBoundingClientRect();
        return `${width}x${height}`;
    };
    let seen = [];
    let measurements = 0;
    lifecycle.subscribe({ result() { measurements += 1; } });

    // Runs frames and size notifications until the page is quiet. Timers wait.
    function settle() {
        for (let round = 0; round < 50; round += 1) {
            page.onLayout?.();
            const next = sized.map(sizeOf);
            const changed = sized.filter((_, index) => next[index] !== seen[index]);
            seen = next;
            // As a browser: only who observes one of them is told.
            [...browser.observers.resize].filter(({ targets }) => changed.some((element) => targets.has(element)))
                .forEach((observer) => observer.callback([]));
            if (!browser.frames.size) return;
            browser.runFrame();
        }
        throw new Error('the page never becomes quiet');
    }
    // Also lets the timers fire. Returns how many did.
    function wait(limit = 10) {
        settle();
        for (let count = 0; count < limit; count += 1) {
            if (!browser.timers.size) return count;
            browser.runTimers();
            settle();
        }
        throw new Error('timers never stop');
    }

    const box = () => {
        const { left, top, width, height } = video.getBoundingClientRect();
        return [left, top, width, height].map((value) => Math.round(value * 10) / 10);
    };
    const resize = ([width, height]) => {
        Object.assign(window, { innerWidth: width, innerHeight: height });
        Object.assign(document, { clientWidth: width, clientHeight: height });
    };
    const placeVideo = ([left, top, width, height]) => {
        page.offset = [left - player.rect[1], top - player.rect[0]];
        page.size = [width, height];
    };
    const api = {
        page, browser, window, document, root, player, video, chat, iframe, details, lifecycle, adapter,
        controller, feature, chatPanel: chatPanel?.panel, playlist: chatPanel?.playlist, info: chatPanel?.info, panelState: chatPanel?.state, buttons, controlRow: buttons?.controlRow, gridButtons: buttons?.gridButtons, events, outcomes, settle, wait, box, resize, placeVideo,
        measurements: () => measurements,
        isApplied: () => video.getAttribute('data-ynv-fullscreen-fit') === 'active',
        // Puts every box where the device had it, without telling anyone.
        arrange(overrides = {}) {
            const next = { ...DEVICE, ...overrides };
            resize(next.view);
            place(player, next.player);
            placeVideo(next.video);
            [chat, iframe].forEach((element) => place(element, next.chat));
            [video.videoWidth, video.videoHeight] = next.intrinsic;
            document.topmost = 'topmost' in next ? next.topmost : iframe;
        },
        enter(overrides) {
            api.arrange(overrides);
            browser.setFullscreen(document);
        },
        // device: the player takes the full width and the video keeps its size
        closeChat() {
            place(player, [0, 36, 923.4, 411.4]);
            [chat, iframe].forEach((element) => place(element, [923.4, 60, 402, 596]));
        },
        openChat() {
            place(player, DEVICE.player);
            [chat, iframe].forEach((element) => place(element, DEVICE.chat));
        },
        // The page has one of them open at a time in their box. isAlone: false is both.
        showPlaylist({ isAlone = true, topmost = chatPanel.playlist } = {}) {
            place(player, DEVICE.player);
            if (isAlone) [chat, iframe].forEach((element) => place(element, null));
            place(chatPanel.playlist, DEVICE.chat);
            if (isAlone) place(chatPanel.info, null);
            document.topmost = topmost;
        },
        // The description, what belongs to the video, or another one of these.
        showInfo({ isAlone = true, topmost = chatPanel.info } = {}) {
            place(player, DEVICE.player);
            if (isAlone) [chat, iframe, chatPanel.playlist].forEach((element) => place(element, null));
            place(chatPanel.info, DEVICE.chat);
            document.topmost = topmost;
        },
        showChat() {
            [chatPanel.playlist, chatPanel.info].forEach((element) => place(element, null));
            api.openChat();
            document.topmost = iframe;
        },
        // Neither: the page takes the box away.
        showNone() {
            place(player, [0, 36, 923.4, 411.4]);
            [chat, iframe, chatPanel.playlist, chatPanel.info].forEach((element) => place(element, null));
        },
        exit() {
            resize([857, 412]);
            place(player, [0, 56, 560, 315]);
            page.offset = [0, 0];
            page.size = [560, 315];
            [chat, iframe].forEach((element) => place(element, [570, 56, 287, 315]));
            if (chatPanel) [chatPanel.playlist, chatPanel.info].forEach((element) => place(element, null));
            browser.setFullscreen(null);
        },
        place
    };
    lifecycle.start();
    settle();
    return api;
}

module.exports = { DEVICE, createFullscreenPage };
