// Pure rules for the seek bar in fullscreen while a panel is open at the right of the player.
// The page makes the bar as wide as the whole screen and turns a touch into a time by that
// width, also where only a part of the player is left: the rest of the bar is under the panel,
// and the second half of the video cannot be reached.
//
// The bar keeps its width, so what is touched is the time that the page finds. It goes to the
// lower edge of the screen from one end to the other, and the panel ends above it. This is
// one mark on the watch page, and seek-across.css does the rest. Nothing is computed for a
// time, and no touch is looked at.
//
// The panel ends there for as long as it is open, not only while the controls are shown:
// what is written in it would go up and down each time otherwise.
//
// Of a live stream that cannot be moved the bar has no use, and would end under the panel. It is
// not seen there (liveBar), but only if the page says both: that this is a live stream, and that
// its bar cannot be moved. The latter alone is also said while something is loading, and of an
// advertisement. The panel keeps its whole height then.
(function (global) {
    const isNode = typeof require === 'function';
    const { isUpright } = isNode ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;
    const { findCover } = isNode ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;
    const { ACROSS_ABOVE_PX, ACROSS_BELOW_PX } = isNode ? require('./control-places-policy.js') : global.YouTubeNarrowViewControlPlacesPolicy;

    const FEATURE = 'seekAcross';
    const TOLERANCE_PX = 2;
    const MARGIN_PX = 24; // the page keeps 12 free at each end of the bar
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const meets = (a, b) => a.left < right(b) - TOLERANCE_PX && right(a) > b.left + TOLERANCE_PX &&
        a.top < bottom(b) - TOLERANCE_PX && bottom(a) > b.top + TOLERANCE_PX;

    // Holds before and after: the mark changes neither how wide something is nor what is open.
    function findBlock(snapshot) {
        const { clientViewport: view, elements, touchControls } = snapshot;
        if (!touchControls.isTouch) return 'no-touch-input';
        if (isUpright(snapshot)) return 'not-landscape';
        const { name, rect: panel } = findCover(snapshot);
        if (!name) return 'no-panel';
        const player = elements.player.rect;
        const bar = elements.controlBar.rect;
        if (panel.left < right(player) - TOLERANCE_PX || right(panel) > view.width + TOLERANCE_PX) return 'panel-not-beside-player';
        // A page that has measured its player itself needs nothing.
        if (right(bar) <= right(player) + TOLERANCE_PX) return 'bar-in-player';
        // Of another width it is still that of the layout before, or of one that is not known.
        if (right(bar) > view.width + TOLERANCE_PX || right(bar) < view.width - MARGIN_PX - TOLERANCE_PX) return 'bar-not-across';
        // Of a live stream that cannot be moved. An advertisement is no reason to move the panel.
        return touchControls.seek?.isSeekable === false && !touchControls.isSetAside ? 'not-seekable' : null;
    }

    function findFailure(snapshot) {
        const { elements, touchControls: { isSetAside, seekBar, seek }, playerParts } = snapshot;
        if (isSetAside) return null; // the bar is where the page has it, meanwhile
        if (!seekBar || !seek?.isAcross) return 'not-effective';
        const area = { left: seekBar.left, width: seekBar.width, top: bottom(seekBar) - ACROSS_ABOVE_PX, height: ACROSS_ABOVE_PX + ACROSS_BELOW_PX };
        const { rect: panel } = findCover(snapshot);
        if (bottom(panel) > area.top + TOLERANCE_PX) return 'panel-on-seek-bar';
        // Where the buttons are and what can be touched can only be told while the controls are
        // shown: the page has moved them out of the screen otherwise. A button of another
        // extension can lie on one of the two places.
        if (playerParts?.isAutoHidden) return null;
        if (seek.reached === 0) return 'not-reached';
        const others = [...(playerParts?.above ?? []), elements.playlistButton?.rect].filter((box) => box?.width > 0);
        return others.some((box) => meets(box, area)) ? 'button-on-seek-bar' : null;
    }

    const box = (rect) => rect && [rect.left, rect.top, rect.width, rect.height].map(Math.round);
    const describeCondition = ({ clientViewport: view }) => `${Math.round(view.width)}|${Math.round(view.height)}`;
    const api = {
        FEATURE, QUIET_CHECKS_MS,
        needs: 'controlPlaces', // its buttons make room for the bar
        resumes: true,
        // Whether the next one can be moved is asked as soon as the page tells of it. The mark
        // that hides a bar (liveBar) does not stay: that one does go by the video.
        staysForNextVideo: true,
        findBlock, findFailure,
        findStartBlock: ({ touchControls: { places } }) => (places && places !== 'fullscreen' ? 'other-places' : null),
        isForeign: () => true, isOrdinaryPause: () => true, // it changes nothing that it asks for
        canChangeQuietly: (block) => ['panel-not-beside-player', 'bar-in-player', 'bar-not-across'].includes(block),
        // What failed beside one panel says nothing about another one.
        describeScope: (snapshot) => findCover(snapshot).name ?? null,
        settlesWithPart: true, // another panel is only fitted into the box after it has come
        describeCondition,
        // A message that lay on the bar for a moment goes, and nothing else had been wrong. What
        // is of the watch page, or stays, is no such thing.
        describeFailure: (failure, before, { touchControls: { seek } }) => ({ isCovered: failure === 'not-reached' && seek.isCovered === true }),
        describeCause: (page, failures) => (failures.some(({ isCovered }) => isCovered) ? {} : null),
        findImprovement: ({ touchControls: { seek } }) => (seek?.isCovered === false ? 'uncovered' : null),
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-seek-across', value: 'active' }],
        describeSituation(snapshot) {
            const { identity, clientViewport, elements, touchControls } = snapshot;
            const { name = null, rect = null } = findCover(snapshot);
            return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, name, box(rect),
                box(elements.player.rect), box(elements.controlBar?.rect), touchControls?.places ?? null, touchControls?.isSetAside ?? null, touchControls?.seek?.isSeekable ?? null,
                touchControls?.seek?.isAcross ? null : touchControls?.seek?.isCovered ?? null]);
        }
    };
    const LIVE_BAR = Object.freeze({
        FEATURE: 'liveBar', QUIET_CHECKS_MS,
        resumes: true,
        findBlock(snapshot) {
            const { touchControls: { isTouch, isSetAside, seek } } = snapshot;
            if (!isTouch) return 'no-touch-input';
            if (isUpright(snapshot)) return 'not-landscape';
            if (!findCover(snapshot).name) return 'no-panel';
            if (!seek) return 'no-bar';
            if (isSetAside) return 'page-shows-something-else';
            if (!seek.isLive) return 'not-live';
            if (seek.isSeekable) return 'can-be-moved';
            return seek.isStarted ? null : 'not-started';
        },
        findStartBlock: () => null,
        findFailure: ({ touchControls: { seek } }) => (seek?.isUnseen === false ? 'not-effective' : null),
        isForeign: () => true, isOrdinaryPause: () => true,
        // A class of the player tells these two, and nothing that is observed.
        canChangeQuietly: (block) => ['not-started', 'page-shows-something-else'].includes(block),
        describeCondition,
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-live-bar', value: 'none' }],
        describeSituation(snapshot) {
            const { identity, clientViewport, touchControls: { isSetAside, seek } } = snapshot;
            return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, findCover(snapshot).name ?? null,
                isSetAside ?? null, seek?.isLive ?? null, seek?.isSeekable ?? null, seek?.isStarted ?? null]);
        }
    });
    api.POLICIES = Object.freeze([api, LIVE_BAR]);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSeekAcrossPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
