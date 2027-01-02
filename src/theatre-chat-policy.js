// Pure rules for the theatre mode with an open chat on a phone held upright. The page then
// keeps the chat beside the player, 402 wide, and does not ask how much is left: 9 of 411.
//
// theatreChat    gives the player the whole width and puts the chat below it
// theatreVideo   the picture, where the page had sized it before and is silent since
//
// The page sizes the picture and the seek bar when it moves its panel, turns or gets another
// video, and is told by nothing that a style changes. So the first one is only a mark that
// stays on the watch page of a phone, and has no effect until the page moves its chat to the
// side (theatre-chat.css). When the page measures then, the width is there already, and
// picture, controls and seeking are its own. The mode itself is never changed.
(function (global) {
    const isNode = typeof require === 'function';
    const { computeVideoContent, computeFitCandidate } = isNode
        ? require('./video-content.js') : global.YouTubeNarrowViewVideoContent;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const TOLERANCE_PX = 1.5;
    const REWRITE_PX = 0.5;
    // The least width with which the controls of the player work (touch-controls-policy.js).
    // With more than that beside the chat, the layout of the page is one that can be used.
    const MIN_PLAYER_PX = 320;
    const MAX_WIDTH_PX = 721.98; // as in theatre-chat.css
    // A picture that fits its player touches two of its edges. One that is smaller than
    // this in both directions was sized for another player.
    const STALE_SHARE = 0.9;

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;

    // Held upright, also while a keyboard makes the page wider than high.
    const isUpright = ({ clientViewport: view, theatre }) => view.width < view.height || theatre.isScreenPortrait === true;

    // Whether the rules of the style sheet match now. The same conditions, in its order.
    const isInEffect = ({ clientViewport: view, fullscreen, theatre }) => theatre?.status === 'MEASURED' && theatre.isTouch &&
        view.width <= MAX_WIDTH_PX && isUpright({ clientViewport: view, theatre }) && fullscreen.state === 'NONE' &&
        theatre.isTheatre && theatre.isFixed && theatre.isSingle;

    // Whether the phone is one on which the page would leave too little. Neither the mode,
    // nor the chat, nor how it is held is asked for: the mark has to be there before.
    function findChatBlock({ clientViewport: view, theatre }) {
        if (!theatre.isTouch) return 'no-touch-input';
        if (theatre.panelWidth === null) return 'panel-width-unknown';
        return Math.min(view.width, view.height) - theatre.panelWidth >= MIN_PLAYER_PX ? 'room-beside-chat' : null;
    }

    // Only while it has an effect. Whether it can be seen from the boxes alone.
    function findChatFailure(snapshot) {
        if (!isInEffect(snapshot) || classifyChatState(snapshot) !== 'OPEN') return null;
        const { clientViewport: view, elements, scroll } = snapshot;
        const [player, chat] = [elements.player.rect, elements.nativeChat.rect];
        if (player.width < view.width - TOLERANCE_PX) return 'player-not-widened';
        if (chat.top < player.top + player.height / 2) return 'chat-not-below-player';
        const left = chat.left + (scroll.x ?? 0);
        return left < -TOLERANCE_PX || left + chat.width > view.width + TOLERANCE_PX ? 'chat-outside-page' : null;
    }

    function describeChatSituation({ identity, clientViewport, elements, fullscreen, theatre }) {
        const box = (name) => elements[name].rect && [elements[name].rect.left, elements[name].rect.width].map(Math.round);
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state,
            theatre?.isTheatre ?? null, theatre?.isFixed ?? null, theatre?.isSingle ?? null, box('player'), box('nativeChat')]);
    }

    const chatPolicy = Object.freeze({
        FEATURE: 'theatreChat',
        // It says nothing about a video, and nothing of it is measured, so it neither waits
        // for the page to settle nor goes and comes with every video (settled-correction.js).
        isStanding: true,
        findBlock: findChatBlock,
        findStartBlock: () => null,
        isForeign: () => true, isOrdinaryPause: () => true, // it changes nothing that it asks for
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-theatre-chat', value: 'active' }],
        findFailure: findChatFailure,
        // What did not work is not tried again until another video, or another screen.
        describeCondition: ({ clientViewport: view, theatre }) =>
            JSON.stringify([Math.min(view.width, view.height), theatre.panelWidth].map(Math.round)),
        describeSituation: describeChatSituation
    });

    // --- the picture ---

    const getCandidate = ({ elements, stage }) => computeFitCandidate(elements.player.rect, stage.video);

    // What must stay true. It goes by the player and by what the page itself has written.
    function findVideoBlock(snapshot) {
        const { clientViewport: view, elements, stage, theatre } = snapshot;
        if (!isInEffect(snapshot)) return 'no-chat-of-theatre-mode';
        if (!theatre.isMarked) return 'player-not-widened';
        const player = elements.player.rect;
        if (player.width < view.width - TOLERANCE_PX || !(player.height > 0)) return 'player-not-widened';
        if (!['absolute', 'relative'].includes(stage.video.position) ||
            !Number.isFinite(stage.video.left) || !Number.isFinite(stage.video.top)) return 'video-position';
        const picture = computeVideoContent(elements.video.rect, stage.video);
        if (picture.status !== 'MEASURED') return `picture:${picture.reason}`;
        return isStale(snapshot) ? null : 'picture-of-the-page';
    }

    // From the size that the page has written, which stays readable under the corrected one.
    function isStale(snapshot) {
        const { written } = snapshot.stage.video;
        const { player } = snapshot.elements;
        return Boolean(written) && written.width > 0 && written.height > 0 &&
            written.width < player.rect.width * STALE_SHARE && written.height < player.rect.height * STALE_SHARE;
    }

    // Offsets in the video's own containing block, before and after correcting.
    function planVideo(snapshot, applied = null) {
        const { rect } = snapshot.elements.video;
        const candidate = getCandidate(snapshot);
        const next = {
            left: candidate.left - (rect.left - snapshot.stage.video.left),
            top: candidate.top - (rect.top - snapshot.stage.video.top),
            width: candidate.width, height: candidate.height
        };
        return Object.fromEntries(Object.entries(next).map(([name, value]) => [name,
            applied && Math.abs(applied[name] - value) < REWRITE_PX ? applied[name] : round(value)]));
    }

    function findVideoFailure(snapshot) {
        const { rect } = snapshot.elements.video;
        const candidate = getCandidate(snapshot);
        const isThere = [[rect.left, candidate.left], [rect.top, candidate.top], [right(rect), right(candidate)], [bottom(rect), bottom(candidate)]]
            .every(([is, wanted]) => Math.abs(is - wanted) <= TOLERANCE_PX);
        return isThere ? null : 'not-effective';
    }

    const videoPolicy = Object.freeze({
        FEATURE: 'theatreVideo',
        findBlock: findVideoBlock,
        findStartBlock: () => null,
        // All of it is told by the player, the mode and the page's own size of the picture.
        isForeign: () => true, isOrdinaryPause: () => true,
        plan: planVideo,
        // The marker comes last, so the rule never matches without its values.
        toOperations: (values) => [
            ...Object.entries(values).map(([name, value]) => ({
                target: 'video', kind: 'property', name: `--ynv-theatre-${name}`, value: `${value}px`
            })),
            { target: 'video', kind: 'attribute', name: 'data-ynv-theatre-fit', value: 'active' }
        ],
        findFailure: findVideoFailure,
        describeSituation(snapshot) {
            const { identity, clientViewport, elements, stage, theatre } = snapshot;
            const box = (rect) => rect && [rect.left, rect.width, rect.height].map(Math.round);
            const { width = null, height = null } = stage?.video?.written ?? {};
            return JSON.stringify([identity.rootKey, clientViewport.width, theatre?.isFixed ?? null, theatre?.isMarked ?? null,
                elements.video.nodeId, box(elements.player.rect), width, height]);
        }
    });

    const api = { MIN_PLAYER_PX, MAX_WIDTH_PX, POLICIES: Object.freeze([chatPolicy, videoPolicy]), isInEffect };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewTheatreChatPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
