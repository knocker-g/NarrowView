// Pure rules for the playlist beside the fullscreen player. The page gives it the width it
// has on a desktop and a gap above it: on a phone in landscape that is almost half of the
// screen. It gets the width and the edges that the chat gets in the same place.
//
// It goes by the screen and the page's own width of the panel only. While the chat is open
// in the same box its width is that of the chat, and this one stands back.
(function (global) {
    const isNode = typeof require === 'function';
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;
    const { TOLERANCE_PX, MIN_SHARE, findWidth, isAtEdge, isInside, classifyPlaylistState } = isNode
        ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;

    const FEATURE = 'fullscreenPlaylist';
    const REWRITE_PX = 0.5;
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    const QUIET_BLOCKS = Object.freeze(['playlist:OFFSCREEN', 'panel-not-at-edge', 'playlist-not-in-panel']);

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const readBoxes = ({ elements }) => ({ panel: elements.playlistPanel?.rect ?? null, playlist: elements.playlist?.rect ?? null });

    // Holds before and after correcting.
    function findBlock(snapshot) {
        const { clientViewport: view } = snapshot;
        if (view.width <= view.height) return 'not-landscape';
        const state = classifyPlaylistState(snapshot);
        if (state !== 'OPEN') return `playlist:${state}`;
        if (classifyChatState(snapshot) === 'OPEN') return 'playlist:BESIDE_CHAT';
        const { panel, playlist } = readBoxes(snapshot);
        if (playlist.width < view.width * MIN_SHARE || panel.height < view.height * MIN_SHARE) return 'transient:playlist';
        if (!isAtEdge(view, panel)) return 'panel-not-at-edge';
        return isInside(panel, playlist) ? null : 'playlist-not-in-panel';
    }

    // own: the width that the page has given to it, which cannot be seen once it is corrected.
    function plan(snapshot, applied = null) {
        const own = applied?.own ?? readBoxes(snapshot).panel.width;
        const wanted = findWidth(snapshot.clientViewport, own);
        return { own, width: applied && Math.abs(applied.width - wanted) < REWRITE_PX ? applied.width : round(wanted) };
    }

    const toOperations = ({ width }) => [
        { target: 'playlistPanel', kind: 'property', name: '--ynv-fs-playlist-width', value: `${width}px` },
        // Last, so that the rule never matches without its value.
        { target: 'playlistPanel', kind: 'attribute', name: 'data-ynv-fullscreen-playlist', value: 'active' }
    ];

    // Whether list and panel are as wanted, and the page has given the rest to the player.
    function findFailure(snapshot, { values }) {
        const { panel, playlist } = readBoxes(snapshot);
        const player = snapshot.elements.player.rect;
        if (Math.abs(playlist.top - panel.top) > TOLERANCE_PX || Math.abs(bottom(playlist) - bottom(panel)) > TOLERANCE_PX) return 'playlist-not-filling';
        if (Math.abs(playlist.width - values.width) > TOLERANCE_PX) return 'width-not-effective';
        return player && right(player) > panel.left + TOLERANCE_PX ? 'player-under-playlist' : null;
    }

    // It neither closes the playlist nor turns the screen.
    const isForeign = (block) => block === 'not-landscape' || block.startsWith('playlist:');

    function describeSituation(snapshot) {
        const { clientViewport, identity } = snapshot;
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height,
            ...Object.values(readBoxes(snapshot)).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock: () => null, isForeign, isOrdinaryPause: (snapshot, block) => isForeign(block),
        canChangeQuietly: (block) => QUIET_BLOCKS.includes(block), plan, toOperations, findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenPlaylistPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
