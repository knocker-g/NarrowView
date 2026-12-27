// Pure rules for the button that opens the recommendations in fullscreen. The page puts it
// in the middle of the player, at the height of the other controls. In a player that is
// narrowed by a panel it lies on the volume or the time there, and takes their touches.
//
// It is moved to where nothing else is: in the row, or above it. It decides last, by where
// the other controls are, and none of them depends on it.
(function (global) {
    const FEATURE = 'fullscreenGrid';
    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    const GAP_PX = 6; // to anything else
    const ABOVE_PX = 12; // to the bar, whose upper edge is the seek bar
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const move = (box, x, y) => ({ ...box, left: box.left + x, top: box.top + y });
    const meets = (a, b, gap) => a.left < right(b) + gap && right(a) + gap > b.left && a.top < bottom(b) + gap && bottom(a) + gap > b.top;

    // The right group is still outside of the player when all corrections begin, and at its
    // former place when the player has changed. Where it is about to come is not free either,
    // or this button would be on the way out for a moment.
    function listOthers({ elements, playerParts }) {
        const [player, bar, group] = [elements.player.rect, elements.controlBar.rect, elements.rightControls.rect];
        const coming = { ...group, left: right(player) - (bar.left - player.left) - group.width };
        return [...playerParts.left, ...playerParts.flexible, ...playerParts.above, group, coming];
    }
    // Also where some of it is not there or not measured, which is told by the capability.
    const listAll = ({ elements, playerParts }) => [
        ...['player', 'controlBar', 'rightControls'].map((name) => elements[name]?.rect ?? null),
        ...['left', 'flexible', 'above'].flatMap((name) => playerParts?.[name] ?? [])
    ];

    const hasBox = ({ elements }) => elements.gridButton?.rect?.width > 0 && elements.gridButton.rect.height > 0;

    function findBlock(snapshot) {
        const { clientViewport: view, elements } = snapshot;
        const player = elements.player.rect;
        if (view.width <= view.height) return 'not-landscape';
        if (player.left < -TOLERANCE_PX || right(player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        if (!hasBox(snapshot) && !snapshot.playerParts.isAutoHidden) return 'no-button';
        // The list is open or moving: the button goes with it.
        if (snapshot.playerParts.isGridOpen) return 'list-open';
        return null;
    }

    const overlaps = (box, snapshot) => listOthers(snapshot).some((other) => meets(box, other, -TOLERANCE_PX));

    // In a player as wide as its controls the place is the page's own choice, whatever it is.
    const isNarrowed = ({ elements }) => right(elements.controlBar.rect) > right(elements.player.rect) + TOLERANCE_PX;

    function findStartBlock(snapshot) {
        if (!isNarrowed(snapshot)) return 'controls-fit';
        if (!hasBox(snapshot)) return 'button-hidden';
        return overlaps(snapshot.elements.gridButton.rect, snapshot) ? null : 'no-overlap';
    }

    // The free place in a line that is closest to where the button would be.
    function findPlace(box, others, { from, to }) {
        const isFree = (left) => left >= from && left + box.width <= to &&
            !others.some((other) => meets({ ...box, left }, other, GAP_PX - 0.01));
        return [box.left, ...others.flatMap((other) => [right(other) + GAP_PX, other.left - GAP_PX - box.width])]
            .filter(isFree).sort((a, b) => Math.abs(a - box.left) - Math.abs(b - box.left))[0] ?? null;
    }

    function plan(snapshot, applied = null) {
        const { elements } = snapshot;
        if (!isNarrowed(snapshot)) return null;
        if (!hasBox(snapshot)) return applied; // judged when it comes back
        const [player, bar] = [elements.player.rect, elements.controlBar.rect];
        // Where the page has put it.
        const own = applied ? move(elements.gridButton.rect, -applied.x, -applied.y) : elements.gridButton.rect;
        if (!overlaps(own, snapshot)) return null;
        const others = listOthers(snapshot);
        const limits = { from: player.left + GAP_PX, to: right(player) - GAP_PX };
        const options = [
            { y: 0, isRaised: false },
            { y: round(bar.top - ABOVE_PX - bottom(own)), isRaised: true }
        ];
        for (const { y, isRaised } of options) {
            const left = findPlace(move(own, 0, y), others, limits);
            if (left === null) continue;
            const x = round(left - own.left);
            const isSame = applied?.isRaised === isRaised && Math.abs(applied.x - x) < REWRITE_PX && Math.abs(applied.y - y) < REWRITE_PX;
            return isSame ? applied : { x, y, isRaised };
        }
        return null; // nowhere: it stays as the page has it
    }

    const toOperations = ({ x, y, isRaised }) => [
        { target: 'gridButtons', kind: 'property', name: '--ynv-grid-x', value: `${x}px` },
        { target: 'gridButtons', kind: 'property', name: '--ynv-grid-y', value: `${y}px` },
        { target: 'gridButtons', kind: 'attribute', name: 'data-ynv-fullscreen-grid', value: isRaised ? 'raised' : 'active' }
    ];

    const findFailure = (snapshot) => (hasBox(snapshot) && overlaps(snapshot.elements.gridButton.rect, snapshot) ? 'not-effective' : null);

    const isForeign = () => true; // it blocks nothing that is asked for here
    const isOrdinaryPause = () => true;
    const canChangeQuietly = (block) => ['player-outside-viewport', 'controls-fit', 'no-overlap'].includes(block);

    function describeSituation(snapshot) {
        const { clientViewport, identity, playerParts } = snapshot;
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, playerParts?.isGridOpen ?? null,
            ...listAll(snapshot).map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isForeign, isOrdinaryPause, canChangeQuietly, plan, toOperations,
        findFailure, describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenGridPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
