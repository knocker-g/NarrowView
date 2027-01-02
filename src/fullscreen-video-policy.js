// Pure rules for fitting the fullscreen picture beside the panel that is open there: the
// chat, or else the playlist, or else any other panel of the page in the same place.
// findBlock() holds what must stay true for as long as the correction is
// applied, and reads only things the correction cannot change. findStartBlock()
// is what justifies starting it; it would no longer hold afterwards, so it must
// never be used to decide whether to keep the correction.
(function (global) {
    const isNode = typeof require === 'function';
    const { computeVideoContent, computeFitCandidate, intersect } = isNode
        ? require('./video-content.js') : global.YouTubeNarrowViewVideoContent;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;
    const { findCover, isBelow } = isNode ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;
    const { isUpright } = isNode ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

    const FEATURE = 'fullscreenVideo';
    const TOLERANCE_PX = 1.5; // rounding between client sizes and rects
    // Boxes passing through an animation can be a few pixels wide. A guard
    // against those, not a layout threshold.
    const MIN_SHARE = 0.2;
    // Smaller differences than this do not rewrite an applied value.
    const REWRITE_PX = 0.5;
    // After another video has come in fullscreen: how long to wait for what no event
    // tells, counted from the last measurement. Not confirmed on a device yet.
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);
    // These depend on where a box is or what is on top, which can change alone. A size,
    // a closed or replaced chat and the data of the picture are told by the page.
    const QUIET_BLOCKS = Object.freeze([
        'chat:OFFSCREEN', 'player-outside-viewport', 'chat-not-beside-player', 'chat-outside-viewport',
        'playlist-not-beside-player', 'playlist-outside-viewport', 'info-not-beside-player', 'info-outside-viewport',
        'chat-not-below-player', 'playlist-not-below-player', 'info-not-below-player',
        'candidate-not-visible', 'no-overlap', 'topmost-unknown', 'topmost:PLAYER', 'topmost:OTHER'
    ]);
    const CLOSED_CHAT = ['ABSENT', 'NOT_DISPLAYED', 'HIDDEN', 'COLLAPSED', 'OFFSCREEN'];

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;

    const getCandidate = ({ elements, stage }) => computeFitCandidate(elements.player.rect, stage.video);

    // Returns a reason code, or null when the correction may stay.
    function findBlock(snapshot) {
        const { clientViewport: view, elements, stage } = snapshot;
        const player = elements.player.rect;
        // On a screen held upright only where the panel is below the player (panel-below.css).
        const isUnder = isBelow(snapshot);
        if (!isUnder && isUpright(snapshot)) return 'not-landscape';
        const { name: cover, rect: panel, block } = findCover(snapshot);
        if (block) return block;
        for (const [name, box] of [['player', player], [cover, panel]]) {
            if (box.width < view.width * MIN_SHARE || box.height < view.height * MIN_SHARE) return `transient:${name}`;
        }
        // The page already made room for the panel. Without that, its width
        // would have to be guessed.
        if (player.left < -TOLERANCE_PX || right(player) > view.width + TOLERANCE_PX) return 'player-outside-viewport';
        if (isUnder ? player.height >= view.height - TOLERANCE_PX : player.width >= view.width - TOLERANCE_PX) return 'player-not-shrunk';
        if (isUnder && panel.top < bottom(player) - TOLERANCE_PX) return `${cover}-not-below-player`;
        if (!isUnder && panel.left < right(player) - TOLERANCE_PX) return `${cover}-not-beside-player`;
        if (right(panel) > view.width + TOLERANCE_PX) return `${cover}-outside-viewport`;
        // Offsets are only meaningful for a plain positioned box.
        if (!['absolute', 'relative'].includes(stage.video.position) ||
            !Number.isFinite(stage.video.left) || !Number.isFinite(stage.video.top)) return 'video-position';
        if (!['contain', 'cover', 'fill'].includes(stage.video.objectFit)) return 'object-fit';
        const picture = computeVideoContent(elements.video.rect, stage.video);
        if (picture.status !== 'MEASURED') return `picture:${picture.reason}`;
        const candidate = getCandidate(snapshot);
        if (candidate.width > view.width + TOLERANCE_PX ||
            candidate.height > view.height + TOLERANCE_PX) return 'candidate-too-large';
        // The picture, not the player: the player may well end below the viewport.
        if (candidate.top < -TOLERANCE_PX || bottom(candidate) > view.height + TOLERANCE_PX ||
            candidate.left < -TOLERANCE_PX || right(candidate) > view.width + TOLERANCE_PX) return 'candidate-not-visible';
        return null;
    }

    // Returns a reason code, or null when the picture really is covered now.
    function findStartBlock(snapshot) {
        const { elements, stage } = snapshot;
        // Below the player nothing of it has to cover the picture: a page that sizes it for the
        // whole screen puts it into the middle of that, which is above, on or in the panel.
        if (isBelow(snapshot)) return isEffective(snapshot) ? 'picture-of-the-page' : null;
        const { rect } = computeVideoContent(elements.video.rect, stage.video);
        const { name, rect: panel, top } = findCover(snapshot);
        const covered = intersect(rect, panel);
        if (!covered || covered.width <= TOLERANCE_PX || covered.height <= TOLERANCE_PX) return 'no-overlap';
        if (top.status !== 'MEASURED') return 'topmost-unknown';
        if (top.owner !== name.toUpperCase()) return `topmost:${top.owner}`;
        return null;
    }

    // Whether the correction is off for an ordinary reason: the chat is closed, or
    // the player was scrolled out of view. Only meaningful for a settled snapshot
    // without the correction. A page that merely reacted to the correction is back
    // to normal by then.
    function isOrdinaryPause(snapshot, block) {
        return block === 'candidate-not-visible' || CLOSED_CHAT.includes(classifyChatState(snapshot));
    }

    // Which panel it is beside. What failed beside one says nothing about another one. That
    // none is open tells nothing: a page could close it because of the correction.
    const describeScope = (snapshot) => findCover(snapshot).name ?? null;

    const canChangeQuietly = (block) => QUIET_BLOCKS.includes(block);

    // Offsets in the video's own containing block, whose origin is the measured
    // position minus the used offset. This holds before and after correcting.
    function plan(snapshot, applied = null) {
        const { elements, stage } = snapshot;
        const candidate = getCandidate(snapshot);
        const next = {
            left: candidate.left - (elements.video.rect.left - stage.video.left),
            top: candidate.top - (elements.video.rect.top - stage.video.top),
            width: candidate.width,
            height: candidate.height
        };
        return {
            // The style sheet asks for it: turned, the values of the other one have no effect.
            place: isBelow(snapshot) ? 'below' : 'active',
            ...Object.fromEntries(Object.entries(next).map(([name, value]) => [name,
                applied && Math.abs(applied[name] - value) < REWRITE_PX ? applied[name] : round(value)]))
        };
    }

    // Whether the video is where the correction wants it.
    function isEffective(snapshot) {
        const { rect } = snapshot.elements.video;
        const candidate = getCandidate(snapshot);
        return ['left', 'top', 'width', 'height']
            .every((name) => Math.abs(rect[name] - candidate[name]) <= TOLERANCE_PX);
    }

    // Changes whenever something the decision depends on has moved.
    function describeSituation(snapshot) {
        const { clientViewport, elements, identity } = snapshot;
        return JSON.stringify([
            identity.rootKey, identity.frameKey, clientViewport.width, clientViewport.height, isBelow(snapshot),
            // Another panel only while it is what the picture stays beside.
            ...['player', 'video', 'nativeChat', ...({ playlist: ['playlist'], info: ['infoPanel'] }[findCover(snapshot).name] ?? [])].map((name) => {
                const { status, nodeId, rect } = elements[name];
                return [status, nodeId, rect && [rect.left, rect.top, rect.width, rect.height].map(Math.round)];
            })
        ]);
    }

    const api = {
        FEATURE, QUIET_CHECKS_MS, findBlock, findStartBlock, isOrdinaryPause, canChangeQuietly, describeScope, plan, isEffective,
        describeSituation
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenVideoPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
