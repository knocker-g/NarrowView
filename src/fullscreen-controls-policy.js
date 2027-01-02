// Pure rules for the row of buttons at the lower edge of the fullscreen player. A page
// in a phone browser makes that row as wide as the screen, also when the chat or another
// panel has taken a part of it: subtitles, settings and the way out of fullscreen are cut
// off then. When the panel has been closed, the row can stay as wide as it was beside it,
// and these buttons are in the middle of the picture. Which panel it is does not matter
// here, so this works without the chat.
//
// What it is decided by (the player and the bar around the row) does not move when the
// row is corrected.
(function (global) {
    const { findRoom } = typeof require === 'function' ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

    const FEATURE = 'fullscreenControls';
    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    const MIN_LEFT_PX = 48; // one button, to play and to stop
    const SHORT_PX = 24; // so much before the end of the player is no margin of the page
    // When the time would be cut off even without the gaps, the buttons get less wide, but
    // not less than this.
    const MIN_BUTTON_PX = 36;
    const MAX_BUTTON_PX = 48;
    const TIME_FRAME_PX = 8; // what is left around the time then
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    const QUIET_BLOCKS = Object.freeze(['player-outside-viewport', 'bar-not-in-player', 'controls-fit']);

    const right = ({ left, width }) => left + width;
    const round = (value) => Math.round(value * 100) / 100;

    const readBoxes = ({ elements }) => Object.fromEntries(
        ['player', 'controlBar', 'controlRow', 'leftControls', 'rightControls'].map((name) => [name, elements[name]?.rect ?? null]));

    const roomOf = ({ player, controlBar }) => findRoom(player, controlBar);

    function findBlock(snapshot) {
        const { clientViewport: view } = snapshot;
        const boxes = readBoxes(snapshot);
        if (view.width <= view.height) return 'not-landscape';
        if (boxes.player.left < -TOLERANCE_PX || right(boxes.player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        if (boxes.controlBar.left < boxes.player.left - TOLERANCE_PX) return 'bar-not-in-player';
        if (!(boxes.rightControls.width > 0)) return 'unknown-controls';
        if (roomOf(boxes).width < boxes.rightControls.width + MIN_LEFT_PX) return 'player-too-narrow';
        return null;
    }

    // The bar, not the row: it still sticks out when the row has been corrected.
    const isBarOff = (boxes) => right(boxes.controlBar) > right(boxes.player) + TOLERANCE_PX ||
        right(boxes.controlBar) < roomOf(boxes).right - SHORT_PX;
    // Where the buttons really are, whatever the bar says.
    const isGroupShort = (boxes) => right(boxes.rightControls) < roomOf(boxes).right - SHORT_PX;

    const isTimeCut = ({ playerParts: { time } }, { rightControls }) => time?.width > 0 && right(time) > rightControls.left + TOLERANCE_PX;
    const isSeenOff = (snapshot, boxes) => isGroupShort(boxes) || isTimeCut(snapshot, boxes);

    const findStartBlock = (snapshot) => {
        const boxes = readBoxes(snapshot);
        return isBarOff(boxes) || isSeenOff(snapshot, boxes) ? null : 'controls-fit';
    };

    // What the left side needs, with and without the gaps between its parts. Parts that
    // give way by themselves, as the title of a chapter, are not among them.
    function measureNeed({ playerParts }, { leftControls }) {
        const { left, time } = playerParts;
        if (!left.length) return { loose: 0, tight: 0 };
        const reach = Math.max(...left.map(right));
        // The box of the time can have given way already, with its text cut off.
        const missing = time ? Math.max(0, right(time) + TIME_FRAME_PX / 2 - reach) : 0;
        return {
            loose: reach + missing - leftControls.left,
            tight: left.reduce((sum, { width }) => sum + width, 0) + missing
        };
    }

    // How wide a button can be so that the whole time is seen, or null when all have room.
    // group: the right one with buttons of full width.
    function findButtonWidth({ playerParts: { left, right: others = [], time = null } }, width, need, group) {
        if (!(time?.width > 0) || need.tight <= width - group) return null;
        const count = left.length - 1 + others.length; // the time is one of the left parts
        const frame = group - others.length * MAX_BUTTON_PX;
        const size = Math.floor((width - frame - time.width - TIME_FRAME_PX) / count);
        return Math.min(Math.max(size, MIN_BUTTON_PX), MAX_BUTTON_PX);
    }

    function follow(need, time, count) {
        const [longer, more] = [time - need.time, count - need.count];
        if (Math.abs(longer) < REWRITE_PX && !more) return need;
        return { loose: need.loose + longer, tight: need.tight + longer, time, count, group: need.group + more * MAX_BUTTON_PX };
    }

    // The need is remembered, because it cannot be seen any more once the gaps are gone. The
    // time is the one part that changes, and is seen in full also where it is cut off.
    function plan(snapshot, applied = null) {
        const boxes = readBoxes(snapshot);
        const wanted = roomOf(boxes).width;
        const width = applied && Math.abs(applied.width - wanted) < REWRITE_PX ? applied.width : round(wanted);
        // What only the buttons have shown cannot be seen any more, so it holds for this width.
        const isOff = applied ? applied.isOff && applied.width === width : isSeenOff(snapshot, boxes);
        if (!isBarOff(boxes) && !isOff) return null;
        const time = snapshot.playerParts.time?.width ?? 0;
        const count = snapshot.playerParts.right?.length ?? 0;
        const need = !applied?.isTight ? { ...measureNeed(snapshot, boxes), time, count, group: boxes.rightControls.width }
            : follow(applied.need, time, count);
        const isTight = need.loose > width - need.group;
        // Placed for a finger (control-places-policy.js), they are not in this row.
        const button = isTight && !snapshot.playerParts.places ? findButtonWidth(snapshot, width, need, need.group) : null;
        return { width, isTight, need, isOff, button };
    }

    const toOperations = ({ width, isTight, button }) => [
        { target: 'controlRow', kind: 'property', name: '--ynv-controls-width', value: `${width}px` },
        ...(button ? [{ target: 'controlRow', kind: 'property', name: '--ynv-controls-button', value: `${button}px` }] : []),
        // Last, so that the rule never matches without its value.
        {
            target: 'controlRow', kind: 'attribute', name: 'data-ynv-fullscreen-controls',
            value: button ? 'tight narrow' : isTight ? 'tight' : 'active'
        }
    ];

    // The way out of fullscreen is at the end of the right group.
    function findFailure(snapshot) {
        const boxes = readBoxes(snapshot);
        const { player, controlBar, rightControls } = boxes;
        return right(rightControls) <= right(player) + TOLERANCE_PX && rightControls.left >= controlBar.left - TOLERANCE_PX &&
            !isGroupShort(boxes) ? null : 'not-effective';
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
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isForeign, isOrdinaryPause, canChangeQuietly, plan, toOperations, resumes: true,
        staysForNextVideo: true, // by the boxes of the player only
        findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenControlsPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
