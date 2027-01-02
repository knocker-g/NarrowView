// The box at the right of the fullscreen player. The page puts one of its panels in it: the
// chat, the playlist, or another one, as the description, what belongs to the video, the
// transcript or comments. Only one is open at a time in every public script that was looked
// at, but more can be.
//
// What the corrections of all of them have in common, and which of them the picture has to
// make room for. It goes in one direction: the screen, the panel that is open, what is left
// for the player, the picture in it, its buttons, its menu. What a panel is called is not
// asked for: a panel is what is in this box and has a size there (youtube-adapter.js).
(function (global) {
    const { classifyChatState } = typeof require === 'function'
        ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const { isUpright } = typeof require === 'function' ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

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
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);

    const right = ({ left, width }) => left + width;

    // Whether an open panel is below the player instead (panel-below.css asks for the same).
    const isBelow = (snapshot) => snapshot.fullscreen.state === 'DOCUMENT' && snapshot.theatre?.isPanelBelow === true && isUpright(snapshot);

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

    // Any other panel. Its box is that of all of them, so where it is tells whether it is open.
    function classifyInfoState({ elements: { infoPanel }, stage, clientViewport: view }) {
        if (!infoPanel || infoPanel.status === 'MISSING') return 'ABSENT';
        if (infoPanel.status === 'NOT_RENDERED') return 'NOT_DISPLAYED';
        if (infoPanel.status !== 'MEASURED' || stage?.info?.status !== 'MEASURED') return 'UNKNOWN';
        if (stage.info.isVisible === false) return 'HIDDEN';
        const { rect } = infoPanel;
        return rect.left < view.width - TOLERANCE_PX && right(rect) > TOLERANCE_PX ? 'OPEN' : 'OFFSCREEN';
    }

    // The panel that the picture has to stay beside. As long as the chat is open nothing of
    // the others is asked for, so what happens to them has no effect then.
    function findCover(snapshot) {
        const chatState = classifyChatState(snapshot);
        if (chatState === 'OPEN') return { name: 'chat', rect: snapshot.elements.nativeChat.rect, top: snapshot.stage.topmost };
        if (classifyPlaylistState(snapshot) === 'OPEN') {
            return { name: 'playlist', rect: snapshot.elements.playlist.rect, top: snapshot.stage.playlist.topmost };
        }
        if (classifyInfoState(snapshot) === 'OPEN') return { name: 'info', rect: snapshot.elements.infoPanel.rect, top: snapshot.stage.info.topmost };
        return { name: null, block: `chat:${chatState}` };
    }

    const REWRITE_PX = 0.5;
    const round = (value) => Math.round(value * 100) / 100;

    // The rules for a panel that gets a share of the screen and the whole height. target: what
    // is written to; readBoxes: that box and what is in it; findOther: a panel that comes first.
    // Which of its blocks can end without an event is up to each.
    function describePanel({ feature, name, target, classify, readBoxes, findOther, quietBlocks, property, marker }) {
        // Holds before and after correcting.
        function findBlock(snapshot) {
            const { clientViewport: view } = snapshot;
            if (isUpright(snapshot)) return 'not-landscape';
            const state = classify(snapshot);
            if (state !== 'OPEN') return `${name}:${state}`;
            const other = findOther(snapshot);
            if (other) return `${name}:BESIDE_${other}`;
            const { panel, content } = readBoxes(snapshot);
            if (content.width < view.width * MIN_SHARE || panel.height < view.height * MIN_SHARE) return `transient:${name}`;
            if (!isAtEdge(view, panel)) return 'panel-not-at-edge';
            return isInside(panel, content) ? null : `${name}-not-in-panel`;
        }

        // own: the width that the page has given to it, which cannot be seen once it is corrected.
        function plan(snapshot, applied = null) {
            const own = applied?.own ?? readBoxes(snapshot).panel.width;
            const wanted = findWidth(snapshot.clientViewport, own);
            return { own, width: applied && Math.abs(applied.width - wanted) < REWRITE_PX ? applied.width : round(wanted) };
        }

        const bottom = ({ top, height }) => top + height;
        // Whether content and panel are as wanted, and the page has given the rest to the player.
        function findFailure(snapshot, { values }) {
            const { panel, content } = readBoxes(snapshot);
            const player = snapshot.elements.player.rect;
            if (Math.abs(content.top - panel.top) > TOLERANCE_PX || Math.abs(bottom(content) - bottom(panel)) > TOLERANCE_PX) return `${name}-not-filling`;
            if (Math.abs(content.width - values.width) > TOLERANCE_PX) return 'width-not-effective';
            return player && right(player) > panel.left + TOLERANCE_PX ? `player-under-${name}` : null;
        }

        // It neither closes the panel nor turns the screen.
        const isForeign = (block) => block === 'not-landscape' || block.startsWith(`${name}:`);
        return Object.freeze({
            FEATURE: feature, QUIET_CHECKS_MS, staysForNextVideo: true, findBlock, findStartBlock: () => null, isForeign,
            isOrdinaryPause: (snapshot, block) => isForeign(block), canChangeQuietly: (block) => quietBlocks.includes(block),
            plan, findFailure,
            toOperations: ({ width }) => [
                { target, kind: 'property', name: property, value: `${width}px` },
                // Last, so that the rule never matches without its value.
                { target, kind: 'attribute', name: marker, value: 'active' }
            ],
            describeSituation(snapshot) {
                const { clientViewport, identity } = snapshot;
                return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height,
                    ...Object.values(readBoxes(snapshot)).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
            }
        });
    }

    const api = { TOLERANCE_PX, MIN_SHARE, isBelow, findWidth, isAtEdge, isInside, classifyPlaylistState, classifyInfoState, findCover, describePanel };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSidePanel = api;
})(typeof window !== 'undefined' ? window : globalThis);
