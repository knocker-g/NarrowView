// Pure rules for the chat beside the fullscreen player. The page gives it the width it has
// on a desktop, a gap above it and a height of its own: on a phone in landscape that is
// almost half of the screen, and its input line is below the lower edge.
//
// It is the first of the corrections in fullscreen. It goes by the screen and the page's
// own width of the panel only, never by the player, the picture or the controls: those
// follow the chat, and nothing leads back.
(function (global) {
    const { classifyChatState } = typeof require === 'function'
        ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const FEATURE = 'fullscreenChat';
    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    // A target that is still to be judged on devices.
    const WIDTH_SHARE = 0.35;
    // The page's own lower limit for this column. Below it messages and the header of the
    // chat break into too many lines.
    const MIN_WIDTH_PX = 300;
    // On a small screen the picture keeps at least as much as the chat gets.
    const MAX_SHARE = 0.5;
    const MIN_SHARE = 0.2; // boxes passing through an animation
    // More than the page's own gap above the chat (24): something else is there.
    const MAX_GAP_PX = 40;
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    const QUIET_BLOCKS = Object.freeze(['chat:OFFSCREEN', 'panel-not-at-edge', 'chat-not-in-panel', 'chat-not-first']);

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const readBoxes = ({ elements }) => ({ panel: elements.chatPanel?.rect ?? null, chat: elements.nativeChat?.rect ?? null });

    // Holds before and after correcting.
    function findBlock(snapshot) {
        const { clientViewport: view } = snapshot;
        const { panel, chat } = readBoxes(snapshot);
        if (view.width <= view.height) return 'not-landscape';
        const chatState = classifyChatState(snapshot);
        if (chatState !== 'OPEN') return `chat:${chatState}`;
        if (chat.width < view.width * MIN_SHARE || panel.height < view.height * MIN_SHARE) return 'transient:chat';
        // Beside the player at the right edge, as the page has it in a phone browser.
        if (Math.abs(right(panel) - view.width) > TOLERANCE_PX || panel.left < view.width * MIN_SHARE) return 'panel-not-at-edge';
        if (chat.left < panel.left - TOLERANCE_PX || right(chat) > right(panel) + TOLERANCE_PX) return 'chat-not-in-panel';
        if (chat.top < panel.top - TOLERANCE_PX || chat.top > panel.top + MAX_GAP_PX) return 'chat-not-first';
        return null;
    }

    const findWidth = (view, own) => Math.min(Math.max(MIN_WIDTH_PX, view.width * WIDTH_SHARE), view.width * MAX_SHARE, own);

    // Judged by the panel, not by the screen: a keyboard can change that one.
    const isFilled = ({ panel, chat }) =>
        Math.abs(chat.top - panel.top) <= TOLERANCE_PX && Math.abs(bottom(chat) - bottom(panel)) <= TOLERANCE_PX;

    // Always: where its place and width are right already, the frame and the corners are left.
    const findStartBlock = () => null;

    // own: the width that the page has given to it, which cannot be seen once it is corrected.
    function plan(snapshot, applied = null) {
        const own = applied?.own ?? readBoxes(snapshot).panel.width;
        const wanted = findWidth(snapshot.clientViewport, own);
        return { own, width: applied && Math.abs(applied.width - wanted) < REWRITE_PX ? applied.width : round(wanted) };
    }

    const toOperations = ({ width }) => [
        { target: 'chatPanel', kind: 'property', name: '--ynv-fs-chat-width', value: `${width}px` },
        // Last, so that the rule never matches without its value.
        { target: 'chatPanel', kind: 'attribute', name: 'data-ynv-fullscreen-chat', value: 'active' }
    ];

    // Whether chat and panel are as wanted, and the page has given the rest to the player.
    function findFailure(snapshot, { values }) {
        const { panel, chat } = readBoxes(snapshot);
        const player = snapshot.elements.player.rect;
        if (!isFilled({ panel, chat })) return 'chat-not-filling';
        if (Math.abs(chat.width - values.width) > TOLERANCE_PX) return 'width-not-effective';
        return player && right(player) > panel.left + TOLERANCE_PX ? 'player-under-chat' : null;
    }

    // It neither closes the chat nor turns the screen.
    const isForeign = (block) => block === 'not-landscape' || block.startsWith('chat:');
    const isOrdinaryPause = (snapshot, block) => isForeign(block);
    const canChangeQuietly = (block) => QUIET_BLOCKS.includes(block);

    function describeSituation(snapshot) {
        const { clientViewport, identity } = snapshot;
        return JSON.stringify([identity.rootKey, identity.frameKey, clientViewport.width, clientViewport.height,
            ...Object.values(readBoxes(snapshot)).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isForeign, isOrdinaryPause, canChangeQuietly, plan, toOperations,
        findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenChatPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
