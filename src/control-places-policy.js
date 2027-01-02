// Pure rules for where the controls of the player are, for a finger: those to play in the
// middle, volume, subtitles and settings at the upper right, the time and the button for
// fullscreen in the row above the seek bar. In fullscreen the page's own buttons for the
// video go below the seek bar, and those that open the chat and the playlist to its right.
//
// Where the page folds some of them away, in fullscreen on a phone held upright, it is the
// arrangement of the normal page (low), with the recommendations in the row of the time.
//
// All of it goes by the part of the player that can be seen, so it is the same beside an
// open chat. A place belongs to one button: when another one is missing it stays empty.
//
// controlPlaces   the whole arrangement (control-places.css). Without it the buttons are in
//                 the row of the page, in the size of touch-controls.css.
// panelButtons    the buttons of the chat and of the playlist, in fullscreen
(function (global) {
    const { findBlock: findTouchBlock, describeScope } = typeof require === 'function' ? require('./touch-controls-policy.js') : global.YouTubeNarrowViewTouchControlsPolicy;
    const { findRoom: findPlayerRoom, findNarrow, findGridPlace, isUpright } = typeof require === 'function' ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

    const TOLERANCE_PX = 2;
    const REWRITE_PX = 0.5;
    const BUTTON_PX = 48;
    // The smallest player that has room for all. Upright: three buttons at the upper right
    // beside the one to play. In fullscreen: below the seek bar, seek bar, row, play, top, and
    // six buttons for the video, 48 wide from 374 on and 36 at least.
    const LEAST = Object.freeze({
        page: Object.freeze({ width: 336, height: 165 }), low: Object.freeze({ width: 336, height: 165 }), fullscreen: Object.freeze({ width: 276, height: 298 })
    });
    // With the volume in the row (player-room.js) only two are at the upper right, and the row needs
    // the most: volume, a long time, the recommendations and the button for fullscreen. No slider
    // opens over the picture: as high as the button to play, which begins 101 above the lower edge
    // of the bar (control-places.css), needs.
    const findLeastBeside = (width) => ({ width: 288, height: 101 + Math.min(Math.max(width - 320, 56), 64) });
    // With less than this that of the playlist does not fit beside those for the video. It goes
    // into the row above, between the recommendations and the button for fullscreen.
    const BESIDE_VIDEO_PX = 300;
    const ROW_PX = 158; // the upper edge of that row above the lower edge of the bar
    // With a finger the seek bar takes touches from 11 below its lower edge to 29 above it.
    const SEEK_BELOW_PX = 11;
    const SEEK_ABOVE_PX = 29;
    // The bar is below these buttons while it goes across (seek-across.css).
    const ACROSS_LIFT_PX = 42;
    // What a finger can touch of the bar where seek-across.css puts it, from its lower edge.
    const ACROSS_ABOVE_PX = 19;
    const ACROSS_BELOW_PX = 21;
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    const MAX_STEPS = 3;

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const isNear = (a, b, by = REWRITE_PX) => Math.abs(a - b) < by;
    const meets = (a, b) => a.left < right(b) - TOLERANCE_PX && right(a) > b.left + TOLERANCE_PX &&
        a.top < bottom(b) - TOLERANCE_PX && bottom(a) > b.top + TOLERANCE_PX;
    // The page shows its buttons for the video, the title and the one before only unfolded.
    const kindOf = (snapshot) => (snapshot.fullscreen.state === 'NONE' ? 'page'
        : isUpright(snapshot) && snapshot.touchControls.isFolded ? 'low' : 'fullscreen');

    const findRoom = ({ elements }) => findPlayerRoom(elements.player.rect, elements.controlBar.rect);

    function findBlock(snapshot) {
        const { clientViewport: view, elements: { player: { rect: player }, controlBar }, touchControls } = snapshot;
        const block = findTouchBlock(snapshot);
        if (block) return block;
        const kind = kindOf(snapshot);
        if (kind !== 'page') {
            if (kind === 'fullscreen' && touchControls.isFolded) return 'folded';
            if (player.left < -TOLERANCE_PX || right(player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        }
        if (controlBar.rect.left < player.left - TOLERANCE_PX || controlBar.rect.height <= 0) return 'bar-not-in-player';
        const room = findRoom(snapshot);
        const least = kind === 'low' && touchControls.isVolumeBeside ? findLeastBeside(room.width) : LEAST[kind];
        return room.width < least.width || room.height < least.height ? 'player-too-small' : null;
    }

    function plan(snapshot, applied = null) {
        const { width, height } = findRoom(snapshot);
        const kind = kindOf(snapshot);
        // beside: the volume with its slider is in the row, and gives way to the time.
        const narrow = [kind === 'fullscreen' && findNarrow({ width, height }), kind !== 'page' && snapshot.touchControls.isVolumeBeside && 'beside'].filter(Boolean).join(' ');
        return applied?.kind === kind && applied.narrow === narrow && isNear(applied.width, width) && isNear(applied.height, height) ? applied
            : { kind, width: round(width), height: round(height), narrow };
    }

    const toOperations = ({ kind, width, height, narrow }) => [
        { target: 'player', kind: 'property', name: '--ynv-places-width', value: `${width}px` },
        { target: 'player', kind: 'property', name: '--ynv-places-height', value: `${height}px` },
        ...(narrow ? [{ target: 'player', kind: 'attribute', name: 'data-ynv-places-narrow', value: narrow }] : []),
        // Last, so that no rule matches without its values.
        { target: 'player', kind: 'attribute', name: 'data-ynv-control-places', value: kind }
    ];

    // By what it has led to: each button in its place, and none on another or the seek bar.
    function findFailure(snapshot) {
        const { elements: { player: { rect: player } }, touchControls: { isSetAside, isSized, parts, seekBar } } = snapshot;
        // Both are written at once. It has no effect alone, and waits for the other then.
        if (!isSized) return 'controls-not-sized';
        // The page shows something else there, and has its own arrangement meanwhile.
        if (isSetAside) return null;
        if (!parts || !seekBar) return 'unreadable';
        const room = findRoom(snapshot);
        const find = (name) => parts.find((part) => part.name === name);
        const [play, settings, fullscreen] = ['play', 'settings', 'fullscreen'].map(find);
        if (!play || !isNear(play.left + play.width / 2, room.left + room.width / 2, TOLERANCE_PX)) return 'not-effective';
        if (settings && settings.top > player.top + BUTTON_PX / 2) return 'not-effective';
        if (fullscreen && !isNear(right(fullscreen), room.right, TOLERANCE_PX)) return 'not-effective';
        const isOut = (part) => part.left < player.left - TOLERANCE_PX || right(part) > right(player) + TOLERANCE_PX ||
            part.top < player.top - TOLERANCE_PX || bottom(part) > bottom(player) + TOLERANCE_PX;
        if (parts.some(isOut)) return 'outside-player';
        const seekArea = { left: player.left, width: player.width, top: bottom(seekBar) - SEEK_ABOVE_PX, height: SEEK_ABOVE_PX + SEEK_BELOW_PX };
        if (parts.some((part) => meets(part, seekArea))) return 'over-seek-bar';
        return parts.some((part, index) => parts.slice(index + 1).some((other) => meets(part, other))) ? 'overlap' : null;
    }

    // Tried again where the player has another size: it can fail in one layout only.
    // And when the controls have their size, which it may not have found.
    const describeCondition = (snapshot) => {
        const { width, height } = findRoom(snapshot);
        return `${kindOf(snapshot)}|${Math.round(width)}|${Math.round(height)}|${snapshot.touchControls.isSized}`;
    };

    function describeSituation({ identity, clientViewport, elements, fullscreen, touchControls }) {
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state,
            touchControls?.isTouch ?? null, touchControls?.isFolded ?? null, touchControls?.isSetAside ?? null, touchControls?.isSized ?? null,
            ...[elements.player?.rect, elements.controlBar?.rect].map((box) => box && [box.left, box.top, box.width, box.height].map(Math.round))]);
    }

    const COMMON = {
        QUIET_CHECKS_MS, isForeign: () => true, isOrdinaryPause: () => true, describeScope, resumes: true,
        staysForNextVideo: true // by the size of the player and by the buttons that are there
    };
    const places = Object.freeze({
        ...COMMON, FEATURE: 'controlPlaces', needs: 'touchControls', findBlock, findStartBlock: () => null, plan, toOperations, findFailure, describeCondition,
        // Also when the page puts another button there, or moves one, with the player as it was.
        describeSituation: (snapshot) => `${describeSituation(snapshot)}|${(snapshot.touchControls?.parts ?? [])
            .map(({ left, top }) => `${Math.round(left)},${Math.round(top)}`).join(' ')}`,
        canChangeQuietly: (block) => ['player-too-small', 'player-outside-viewport', 'bar-not-in-player', 'folded'].includes(block)
    });

    // --- chat and playlist ---

    const hasPlaylist = ({ elements }) => elements.playlistButton?.rect?.width > 0;

    // The last button that stays pressed is that of the chat when there is a chat, and when
    // it is pressed just while the chat is open. Otherwise all stay together. It only
    // changes where a button is: whichever it is does what its own picture says.
    function isChatButton({ clientViewport, elements: { nativeChat }, panelToggles, stage }) {
        if (!(panelToggles?.count > 0) || nativeChat.status === 'MISSING') return false;
        // A closed one can keep its size, outside of the screen.
        const isOpen = nativeChat.rect?.width > 0 && nativeChat.rect.left < clientViewport.width && stage?.chatVisible?.value === true;
        return panelToggles.pressed === String(isOpen);
    }

    function findPanelBlock(snapshot) {
        if (!['fullscreen', 'low'].includes(snapshot.touchControls.places) || !snapshot.touchControls.isSized) return findTouchBlock(snapshot) ?? 'controls-not-placed';
        return findBlock(snapshot);
    }

    // At the right end below the seek bar, as high as the other buttons there. In a low player,
    // which has none there, above the button for fullscreen. That is below the settings only where
    // the player is high enough, and otherwise it is beside that button, in the row.
    const isInRow = (snapshot) => (snapshot.touchControls.places === 'low' ? findRoom(snapshot).height < LOW_ABOVE_PX
        : findRoom(snapshot).width < BESIDE_VIDEO_PX - REWRITE_PX);
    const LOW_PX = 97 + BUTTON_PX;
    const LOW_ABOVE_PX = LOW_PX + BUTTON_PX + 8;
    function findPlaylistPlace(snapshot) {
        const room = findRoom(snapshot);
        if (snapshot.touchControls.places === 'low') {
            if (!isInRow(snapshot)) return { left: room.right - BUTTON_PX, top: room.bottom - LOW_PX };
            const row = findGridPlace(room, 'low', BUTTON_PX, snapshot.elements.rightControls?.rect);
            return { left: room.right - 2 * BUTTON_PX - 8, top: row.bottom - BUTTON_PX };
        }
        if (isInRow(snapshot)) return { left: room.right - 2 * BUTTON_PX - 8, top: room.bottom - ROW_PX };
        const lift = snapshot.touchControls.seek?.isAcross ? ACROSS_LIFT_PX : 0;
        return { left: room.right - BUTTON_PX, top: room.bottom - 4 - BUTTON_PX - lift };
    }

    // The button is shifted from where the page has it. That place can change, so the
    // shift goes by what is left to its new place, in a few steps at most.
    function planPlaylist(snapshot, applied) {
        const place = findPlaylistPlace(snapshot);
        const isSame = applied && isNear(applied.place.left, place.left) && isNear(applied.place.top, place.top);
        const { x, y, steps } = isSame ? applied : { x: applied?.x ?? 0, y: applied?.y ?? 0, steps: 0 };
        const { rect } = snapshot.elements.playlistButton;
        const [restX, restY] = [place.left - rect.left, place.top - rect.top];
        if (isSame && ((Math.abs(restX) < REWRITE_PX && Math.abs(restY) < REWRITE_PX) || steps >= MAX_STEPS)) return applied;
        return { x: round(x + restX), y: round(y + restY), steps: steps + 1, place, isInRow: isInRow(snapshot) };
    }

    function planPanels(snapshot, applied = null) {
        // While the chat opens or closes, its button is pressed a moment earlier.
        const hasChat = applied?.hasChat && applied.count === snapshot.panelToggles?.count
            ? snapshot.elements.nativeChat.status !== 'MISSING' : isChatButton(snapshot);
        const playlist = hasPlaylist(snapshot) ? planPlaylist(snapshot, applied?.playlist ?? null) : null;
        if (!hasChat && !playlist) return null;
        const count = snapshot.panelToggles?.count ?? 0;
        return applied && applied.hasChat === hasChat && applied.playlist === playlist && applied.count === count
            ? applied : { hasChat, playlist, count };
    }

    const panels = Object.freeze({
        ...COMMON, FEATURE: 'panelButtons',
        findBlock: findPanelBlock,
        findStartBlock: (snapshot) => (hasPlaylist(snapshot) || isChatButton(snapshot) ? null : 'no-panel-button'),
        canChangeQuietly: (block) => ['controls-not-placed', 'no-panel-button'].includes(block),
        plan: planPanels,
        toOperations: ({ hasChat, playlist }) => [
            ...(playlist ? [
                { target: 'player', kind: 'property', name: '--ynv-playlist-x', value: `${playlist.x}px` },
                { target: 'player', kind: 'property', name: '--ynv-playlist-y', value: `${playlist.y}px` }
            ] : []),
            {
                target: 'player', kind: 'attribute', name: 'data-ynv-panel-buttons',
                value: [hasChat && 'chat', playlist && 'playlist', playlist?.isInRow && 'row'].filter(Boolean).join(' ')
            }
        ],
        findFailure(snapshot, { values }) {
            if (snapshot.touchControls.isSetAside || !values.playlist || !hasPlaylist(snapshot)) return null;
            const { rect } = snapshot.elements.playlistButton;
            const { left, top } = findPlaylistPlace(snapshot);
            return isNear(rect.left, left, TOLERANCE_PX) && isNear(rect.top, top, TOLERANCE_PX) ? null : 'not-effective';
        },
        describeSituation: (snapshot) => {
            const { panelToggles, touchControls } = snapshot;
            return JSON.stringify([describeSituation(snapshot), touchControls?.places ?? null, panelToggles?.count ?? null,
                panelToggles?.pressed ?? null, hasPlaylist(snapshot), touchControls?.seek?.isAcross ?? null]);
        }
    });

    const api = { POLICIES: Object.freeze([places, panels]), ACROSS_ABOVE_PX, ACROSS_BELOW_PX };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewControlPlacesPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
