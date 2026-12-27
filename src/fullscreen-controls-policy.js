// Pure rules for the row of buttons at the lower edge of the fullscreen player. A page
// in a phone browser makes that row as wide as the screen, also when the chat or another
// panel has taken a part of it: subtitles, settings and the way out of fullscreen are cut
// off then. Which panel it is does not matter here, so this works without the chat.
//
// What it is decided by (the player and the bar around the row) does not move when the
// row is corrected.
(function (global) {
    const FEATURE = 'fullscreenControls';
    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    const MIN_LEFT_PX = 48; // one button, to play and to stop
    const GAP_PX = 8; // on each side of the button between the two groups
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    const QUIET_BLOCKS = Object.freeze(['player-outside-viewport', 'bar-not-in-player', 'controls-fit']);

    const right = ({ left, width }) => left + width;
    const round = (value) => Math.round(value * 100) / 100;

    const readBoxes = ({ elements }) => Object.fromEntries(
        ['player', 'controlBar', 'controlRow', 'leftControls', 'rightControls'].map((name) => [name, elements[name]?.rect ?? null]));

    // As far from the right edge of the player as the bar is from the left one.
    const findRoom = ({ player, controlBar }) => right(player) - controlBar.left - (controlBar.left - player.left);

    function findBlock(snapshot) {
        const { clientViewport: view } = snapshot;
        const boxes = readBoxes(snapshot);
        if (view.width <= view.height) return 'not-landscape';
        if (boxes.player.left < -TOLERANCE_PX || right(boxes.player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        if (boxes.controlBar.left < boxes.player.left - TOLERANCE_PX) return 'bar-not-in-player';
        if (!(boxes.rightControls.width > 0)) return 'unknown-controls';
        if (findRoom(boxes) < boxes.rightControls.width + MIN_LEFT_PX) return 'player-too-narrow';
        return null;
    }

    // The bar, not the row: it still sticks out when the row has been corrected.
    const isTooWide = ({ player, controlBar }) => right(controlBar) > right(player) + TOLERANCE_PX;

    const findStartBlock = (snapshot) => (isTooWide(readBoxes(snapshot)) ? null : 'controls-fit');

    // What the left side needs, with and without the gaps between its parts. Parts that
    // give way by themselves, as the title of a chapter, are not among them.
    function measureNeed({ playerParts }, { leftControls }) {
        const { left } = playerParts;
        if (!left.length) return { loose: 0, tight: 0 };
        return {
            loose: Math.max(...left.map(right)) - leftControls.left,
            tight: left.reduce((sum, { width }) => sum + width, 0)
        };
    }

    // The need is remembered, because it cannot be seen any more once the gaps are gone.
    function plan(snapshot, applied = null) {
        const boxes = readBoxes(snapshot);
        if (!isTooWide(boxes)) return null;
        const wanted = findRoom(boxes);
        const width = applied && Math.abs(applied.width - wanted) < REWRITE_PX ? applied.width : round(wanted);
        const need = applied?.isTight ? applied.need : measureNeed(snapshot, boxes);
        const room = width - boxes.rightControls.width;
        const button = snapshot.elements.gridButton?.rect;
        // While the controls are hidden it has no box. Its room stays, or the row would move
        // each time they come back.
        const reserve = button?.width > 0 ? Math.ceil(button.width) + 2 * GAP_PX
            : (snapshot.playerParts.isAutoHidden && applied?.wanted) || 0;
        // The button between the groups keeps its place in the row if it can. It has
        // another way out (fullscreen-grid-policy.js); the left side has none.
        const [isTight, kept] = [[false, reserve], [true, reserve], [false, 0]]
            .find(([tight, space]) => (tight ? need.tight : need.loose) <= room - space) ?? [true, 0];
        return { width, reserve: kept, wanted: reserve, isTight, need };
    }

    const toOperations = ({ width, reserve, isTight }) => [
        { target: 'controlRow', kind: 'property', name: '--ynv-controls-width', value: `${width}px` },
        { target: 'controlRow', kind: 'property', name: '--ynv-controls-reserve', value: `${reserve}px` },
        // Last, so that the rule never matches without its values.
        { target: 'controlRow', kind: 'attribute', name: 'data-ynv-fullscreen-controls', value: isTight ? 'tight' : 'active' }
    ];

    // The way out of fullscreen is at the end of the right group.
    function findFailure(snapshot) {
        const { player, controlBar, rightControls } = readBoxes(snapshot);
        return right(rightControls) <= right(player) + TOLERANCE_PX && rightControls.left >= controlBar.left - TOLERANCE_PX
            ? null : 'not-effective';
    }

    // The correction changes none of what blocks it.
    const isForeign = () => true;
    const isOrdinaryPause = () => true;
    const canChangeQuietly = (block) => QUIET_BLOCKS.includes(block);

    function describeSituation(snapshot) {
        const { clientViewport, identity } = snapshot;
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height,
            ...Object.values(readBoxes(snapshot)).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isForeign, isOrdinaryPause, canChangeQuietly, plan, toOperations,
        findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenControlsPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
