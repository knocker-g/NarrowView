// Pure rules for a panel in fullscreen on a screen held upright: chat, playlist, or any other
// one of the page (side-panel.js). The page keeps it beside the player, 402 wide, and does not
// ask how much is left: 9 of 411, and nothing of 360.
//
// Here the picture is above and the panel below it. As with the theatre mode
// (theatre-chat-policy.js) this is one mark that stays on the watch page and has no effect by
// itself. The style sheet (panel-below.css) asks for the page's own state again, so when the
// page opens a panel and measures its player the whole width is there already. Nothing is
// computed here: how high the player is follows from the screen and the shape of the video.
(function (global) {
    const isNode = typeof require === 'function';
    const { isUpright } = isNode ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;
    const { isBelow, findCover, TOLERANCE_PX } = isNode ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;

    // Less than this is no place for both: a player that can be used, and as much below it.
    const MIN_HEIGHT_PX = 440;
    const bottom = ({ top, height }) => top + height;

    // Goes by the screen. A keyboard makes the page lower for a while, also one that stays higher
    // than wide, and nothing is to change place then.
    function findBlock({ clientViewport: view, theatre }) {
        if (!theatre.isTouch) return 'no-touch-input';
        return view.width <= view.height && Math.max(view.height, theatre.screenHeight ?? 0) < MIN_HEIGHT_PX ? 'no-room' : null;
    }

    // Only while it has an effect. Not where the panel is from left to right: it slides in.
    function findFailure(snapshot) {
        const { clientViewport: view, elements: { player, chatPanel } } = snapshot;
        if (!isBelow(snapshot) || !player.rect) return null;
        const { name, rect: panel } = findCover(snapshot);
        // The page moves the chat into its box a moment after fullscreen has begun.
        if (!name || (name === 'chat' && chatPanel?.status !== 'MEASURED')) return null;
        if (player.rect.width < view.width - TOLERANCE_PX) return 'player-not-widened';
        if (panel.top < bottom(player.rect) - TOLERANCE_PX) return 'panel-not-below';
        return panel.width > view.width + TOLERANCE_PX || bottom(panel) > view.height + TOLERANCE_PX ? 'panel-outside-screen' : null;
    }

    const box = (rect) => rect && [rect.top, rect.width, rect.height].map(Math.round);
    const api = Object.freeze({
        FEATURE: 'panelBelow',
        // It says nothing about a video, and nothing of it is measured (settled-correction.js).
        isStanding: true,
        findBlock, findFailure,
        findStartBlock: () => null,
        isForeign: () => true, isOrdinaryPause: () => true, // it changes nothing that it asks for
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-panel-below', value: 'active' }],
        // What did not work is not tried again until another video, or another screen.
        describeCondition: ({ clientViewport: view }) => String(Math.round(Math.min(view.width, view.height))),
        describeSituation(snapshot) {
            const { identity, clientViewport, elements, fullscreen } = snapshot;
            const { name = null, rect = null } = isUpright(snapshot) && fullscreen.state !== 'NONE' ? findCover(snapshot) : {};
            return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state, name, box(rect), box(elements.player.rect)]);
        }
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPanelBelowPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
