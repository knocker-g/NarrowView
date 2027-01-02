// Pure rules for the button that opens the recommendations in fullscreen. The page puts it
// in the middle of the player, at the height of the other controls. In a small player it
// lies on the volume or the time there, and takes their touches.
//
// The left side gets longer by itself: the slider of the volume opens, the time gets more
// digits, a chapter has a longer name. None of that changes the size of a box that is
// observed. So the button stays in the row only where all of it has room, and otherwise
// has a place above the row, at the left end, where nothing of that reaches it: away from
// the middle of the picture, from subtitles and from what the page shows at the right.
//
// Where the controls are placed for a finger (control-places-policy.js), what the page
// shows for the video is at its height. The button then goes into the row above the seek
// bar, between the time and the way out of fullscreen, or where player-room.js finds a place
// beside a long time in a narrow player.
//
// Where the volume has its slider beside it, in the row before the time, the button is in the
// middle of what both leave of the row of a low player.
//
// On a screen held upright they are not placed where the player is too small for it, as when
// the page lifts its controls by a part of the recommendations. The time reaches the middle of
// the row there, so the button goes above the row too.
//
// It decides last, by where the other controls are, and none of them depends on it.
(function (global) {
    const { findRoom, findGridPlace, isUpright } = typeof require === 'function' ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

    const FEATURE = 'fullscreenGrid';
    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    const GAP_PX = 8; // to anything else
    // How much longer the left side can get: the slider (52 and its margins 19) and the
    // digits from 0:00 to 10:00:00 (about 40).
    const GROWTH_PX = 112;
    // Above the bar is the seek bar. With a finger the page takes touches for it up to 29
    // above its lower edge, which is the upper edge of the bar.
    const SEEK_REACH_PX = 29;
    const ABOVE_PX = SEEK_REACH_PX + GAP_PX;
    // At the upper left of a small player is the button that unfolds the others (touch-controls.css).
    const FOLDED_PX = 60;
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const meets = (a, b, gap) => a.left < right(b) + gap && right(a) + gap > b.left && a.top < bottom(b) + gap && bottom(a) + gap > b.top;
    const readBoxes = ({ elements }) => ({
        player: elements.player?.rect ?? null, bar: elements.controlBar?.rect ?? null, group: elements.rightControls?.rect ?? null
    });

    // Where the right group is, or is about to come when it still sticks out of the player.
    const findGroupLeft = ({ player, bar, group }) => Math.min(group.left, findRoom(player, bar).right - group.width);
    const findPlace = (snapshot, width) => {
        const { player, bar, group } = readBoxes(snapshot);
        return findGridPlace(findRoom(player, bar), snapshot.playerParts.places, width, group, snapshot.playerParts);
    };
    const findReach = ({ playerParts: { left, flexible } }) => Math.max(0, ...[...left, ...flexible].map(right));

    const hasBox = ({ elements }) => elements.gridButton?.rect?.width > 0 && elements.gridButton.rect.height > 0;

    function findBlock(snapshot) {
        const { clientViewport: view, elements } = snapshot;
        const player = elements.player.rect;
        if (player.left < -TOLERANCE_PX || right(player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        if (!hasBox(snapshot) && !snapshot.playerParts.isAutoHidden) return 'no-button';
        // The list is open or moving: the button goes with it.
        if (snapshot.playerParts.isGridOpen) return 'list-open';
        return null;
    }

    // own: the box where the page has put it. growth: what the left side may still need.
    function isInTheWay(own, snapshot, growth) {
        if (snapshot.playerParts.places) return true;
        if (snapshot.playerParts.flexible.length) return true; // takes all the room it gets
        return findReach(snapshot) + growth > own.left || right(own) + GAP_PX > findGroupLeft(readBoxes(snapshot));
    }

    function findStartBlock(snapshot) {
        if (!hasBox(snapshot)) return 'button-hidden';
        return isInTheWay(snapshot.elements.gridButton.rect, snapshot, GROWTH_PX) ? null : 'enough-room';
    }

    // Where the page puts it. Read before anything is written, and remembered: afterwards it
    // cannot be seen, and to take off what was written would go astray where that has no
    // effect. It is always in the middle, at the same height beside the bar.
    function findOwn(snapshot, applied) {
        if (!applied) return snapshot.elements.gridButton.rect;
        const { player, bar } = readBoxes(snapshot);
        const { width, height, below } = applied.own;
        return { left: player.left + (player.width - width) / 2, top: bar.top + below, width, height };
    }

    // At the left end above the row, or in the middle where that end is taken. In the lowest
    // player the gap to the seek bar gets smaller, and the button stays inside.
    function findRaised(snapshot, own) {
        const { player, bar } = readBoxes(snapshot);
        const top = bar.top - ABOVE_PX - own.height;
        const isTaken = isUpright(snapshot) && top < player.top + FOLDED_PX;
        return isTaken ? [0, round(Math.max(top, player.top) - own.top)] : [round(bar.left - own.left), round(top - own.top)];
    }

    function plan(snapshot, applied = null) {
        if (!applied && !hasBox(snapshot)) return null;
        const { bar } = readBoxes(snapshot);
        const own = findOwn(snapshot, applied);
        // Once it is moved it needs clearly more room to go back, or it could go to and fro.
        if (!isInTheWay(own, snapshot, applied ? 2 * GROWTH_PX : GROWTH_PX)) return null;
        const place = snapshot.playerParts.places && findPlace(snapshot, own.width);
        const [x, y] = place ? [place.left === null ? 0 : round(place.left - own.left), round(place.bottom - bottom(own))]
            : findRaised(snapshot, own);
        const value = isUpright(snapshot) ? 'upright' : 'raised';
        const isSame = applied && applied.value === value && Math.abs(applied.x - x) < REWRITE_PX && Math.abs(applied.y - y) < REWRITE_PX;
        return isSame ? applied : { x, y, value, own: applied?.own ?? { width: own.width, height: own.height, below: own.top - bar.top } };
    }

    const toOperations = ({ x, y, value }) => [
        { target: 'gridButtons', kind: 'property', name: '--ynv-grid-x', value: `${x}px` },
        { target: 'gridButtons', kind: 'property', name: '--ynv-grid-y', value: `${y}px` },
        // Last, so that the rule never matches without its values.
        { target: 'gridButtons', kind: 'attribute', name: 'data-ynv-fullscreen-grid', value }
    ];

    // Judged when it can be seen.
    function findFailure(snapshot) {
        if (!hasBox(snapshot)) return null;
        const { player, bar } = readBoxes(snapshot);
        const button = snapshot.elements.gridButton.rect;
        // Beside the popover of the volume and what else comes up above the row.
        const lowest = snapshot.playerParts.places ? findPlace(snapshot, button.width).bottom : bar.top - SEEK_REACH_PX;
        const isFree = bottom(button) <= lowest + TOLERANCE_PX && button.top >= player.top - TOLERANCE_PX &&
            !snapshot.playerParts.above.some((other) => meets(button, other, -TOLERANCE_PX));
        return isFree ? null : 'not-effective';
    }

    const isForeign = () => true; // it blocks nothing that is asked for here
    const isOrdinaryPause = () => true;
    // What is in its way with the screen held one way is not there with the other.
    const describeScope = (snapshot) => (isUpright(snapshot) ? 'upright' : 'across');
    const canChangeQuietly = (block) => ['player-outside-viewport', 'enough-room'].includes(block);

    // Only what decides the place. The parts of the left side change all the time.
    function describeSituation(snapshot) {
        const { clientViewport, identity, playerParts } = snapshot;
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, playerParts?.isGridOpen ?? null, playerParts?.places ?? null, isUpright(snapshot),
            ...Object.values(readBoxes(snapshot)).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isForeign, isOrdinaryPause, canChangeQuietly, describeScope, plan, toOperations, resumes: true,
        staysForNextVideo: true, // by the boxes of the player only
        findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenGridPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
