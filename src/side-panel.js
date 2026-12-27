// The box at the right of the fullscreen player. The page puts one of its panels in it: the
// chat, the playlist, or another one (comments, description), which is left as it is. Only
// one is open at a time in every public script that was looked at, but both can be.
//
// What the corrections of the chat and of the playlist have in common, and which of the two
// the picture has to make room for. Each reads its own panel only, and neither the other's.
(function (global) {
    const { classifyChatState } = typeof require === 'function'
        ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const TOLERANCE_PX = 1.5;
    // A target that is still to be judged on devices.
    const WIDTH_SHARE = 0.35;
    // The page's own lower limit for this column. Below it messages and the header of the
    // chat break into too many lines, and a title of the playlist has less than 8 characters
    // in a line: index 24, picture 100, menu 40 and spaces 24 leave 112, at 14 each.
    const MIN_WIDTH_PX = 300;
    // On a small screen the picture keeps at least as much as the panel gets.
    const MAX_SHARE = 0.5;
    const MIN_SHARE = 0.2; // boxes passing through an animation

    const right = ({ left, width }) => left + width;

    // own: the width that the page gives to it, which is never exceeded.
    const findWidth = (view, own) => Math.min(Math.max(MIN_WIDTH_PX, view.width * WIDTH_SHARE), view.width * MAX_SHARE, own);

    // Beside the player at the right edge, as the page has it in a phone browser.
    const isAtEdge = (view, panel) => Math.abs(right(panel) - view.width) <= TOLERANCE_PX && panel.left >= view.width * MIN_SHARE;
    const isInside = (panel, box) => box.left >= panel.left - TOLERANCE_PX && right(box) <= right(panel) + TOLERANCE_PX;

    // The playlist, only where it is in that box and is shown there.
    function classifyPlaylistState({ elements, stage, clientViewport: view }) {
        const { playlist, playlistPanel } = elements;
        if (!playlistPanel || playlistPanel.status === 'MISSING' || playlist.status === 'MISSING') return 'ABSENT';
        if ([playlist.status, playlistPanel.status].includes('NOT_RENDERED')) return 'NOT_DISPLAYED';
        if (playlist.status !== 'MEASURED' || playlistPanel.status !== 'MEASURED' || stage?.playlist?.status !== 'MEASURED') return 'UNKNOWN';
        if (stage.playlist.isVisible === false) return 'HIDDEN';
        if (stage.playlist.isCollapsed || !(playlist.rect.width > 0 && playlist.rect.height > 0)) return 'COLLAPSED';
        return playlist.rect.left < view.width - TOLERANCE_PX && right(playlist.rect) > TOLERANCE_PX ? 'OPEN' : 'OFFSCREEN';
    }

    // The panel that the picture has to stay beside. As long as the chat is open nothing of
    // the playlist is asked for, so what happens to the playlist has no effect then.
    function findCover(snapshot) {
        const chatState = classifyChatState(snapshot);
        if (chatState === 'OPEN') return { name: 'chat', rect: snapshot.elements.nativeChat.rect, top: snapshot.stage.topmost };
        if (classifyPlaylistState(snapshot) !== 'OPEN') return { name: null, block: `chat:${chatState}` };
        return { name: 'playlist', rect: snapshot.elements.playlist.rect, top: snapshot.stage.playlist.topmost };
    }

    const api = { TOLERANCE_PX, MIN_SHARE, findWidth, isAtEdge, isInside, classifyPlaylistState, findCover };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSidePanel = api;
})(typeof window !== 'undefined' ? window : globalThis);
