// Pure rules for the controls of the player where a finger is the main input. The page
// makes them for a mouse: in a small player the button for fullscreen is 32 wide and lies
// 5 below the seek bar, so that a finger beside it jumps to the end of the video.
//
// touchControls   larger buttons, away from the seek bar
// openControls    subtitles, settings, fullscreen and the time without unfolding them
// buttonHints     no explanation of a button when it is touched
// theatreButton   on a phone held upright only as the way out of the theatre mode
//
// Each is a mark on the player, and touch-controls.css does the rest: nothing of the
// page is moved, copied or pressed. They do not need each other.
(function (global) {
    const TOLERANCE_PX = 1.5;
    const BUTTON_PX = 48;
    const NARROW_PX = 36; // the least width in fullscreen-controls-policy.js
    const MIN_WIDTH_PX = 320;
    // Beside a panel in fullscreen on the smallest phones: 600 wide, of which 300 are the panel.
    const MIN_FULLSCREEN_WIDTH_PX = 300;
    const MIN_HEIGHT_PX = 160;
    const PHONE_WIDTH_PX = 721.98; // up to here theatre-chat.css puts the chat below the player
    const QUIET_CHECKS_MS = Object.freeze([600, 900]);

    const round = (value) => Math.round(value * 100) / 100;
    const mark = (name, value = 'on') => ({ target: 'player', kind: 'attribute', name: `data-ynv-${name}`, value });

    function findBlock({ elements, fullscreen, touchControls }) {
        if (!touchControls.isTouch) return 'no-touch-input';
        if (!touchControls.isKnown) return 'unknown-look';
        const { width, height } = elements.player.rect;
        const least = fullscreen.state === 'NONE' ? MIN_WIDTH_PX : MIN_FULLSCREEN_WIDTH_PX;
        return width < least || height < MIN_HEIGHT_PX ? 'player-too-small' : null;
    }

    // On a phone, where the page may have folded it away. In a landscape or on a larger screen
    // the button is that of the page.
    function findOtherThanUpright(snapshot) {
        const { clientViewport: { width, height }, fullscreen, touchControls } = snapshot;
        if (width >= height || fullscreen.state !== 'NONE') return 'not-upright';
        return touchControls.isFolded || width <= PHONE_WIDTH_PX ? null : 'nothing-folded';
    }

    // The mark also stays where nothing is folded: no rule matches there.
    const findUnfolding = ({ touchControls }) => (touchControls.unfolds === 0 || touchControls.isAutoplayAlone ? null : 'something-to-unfold');

    // As far as the bar is up from the lower edge, as it is over the recommendations.
    const findHeight = ({ elements: { player, controlBar } }) =>
        round(controlBar.rect.top + controlBar.rect.height - player.rect.top);

    function describeSituation({ identity, clientViewport, elements, fullscreen, touchControls }) {
        const box = elements.player?.rect;
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state,
            touchControls?.isTouch ?? null, touchControls?.isFolded ?? null, box && [box.width, box.height].map(Math.round)]);
    }

    const describeScope = ({ fullscreen }) => (fullscreen.state === 'NONE' ? 'page' : 'fullscreen');

    // findMore: a reason of its own to stay away.
    const describePolicy = (FEATURE, { findMore = () => null, plan = () => ({}), toOperations, findFailure = () => null }) => Object.freeze({
        FEATURE, QUIET_CHECKS_MS,
        findBlock: (snapshot) => findBlock(snapshot) ?? findMore(snapshot),
        findStartBlock: () => null,
        // None of what blocks it can come from it.
        isForeign: () => true, isOrdinaryPause: () => true, describeScope, resumes: true,
        // It goes by the player and the finger. Taken off and put back with every video, the
        // page's own row was seen for a third of a second each time.
        staysForNextVideo: true,
        canChangeQuietly: (block) => ['player-too-small', 'nothing-folded'].includes(block),
        plan, toOperations, describeSituation,
        // While the page shows something else in these boxes, nothing can be told.
        findFailure: (snapshot) => (snapshot.touchControls.isSetAside ? null : findFailure(snapshot))
    });

    const POLICIES = Object.freeze([
        describePolicy('touchControls', {
            toOperations: () => [mark('touch-controls')],
            // Beside a wide panel another correction makes them narrower on purpose, not lower.
            findFailure: ({ touchControls: { play, isNarrowed } }) =>
                ([[play.width, isNarrowed ? NARROW_PX : BUTTON_PX], [play.height, BUTTON_PX]].some(([size, least]) => size > 0 && size < least - TOLERANCE_PX) ? 'not-effective' : null)
        }),
        // Marked also while nothing is folded, where no rule matches: the page folds them
        // when fullscreen is left, and what goes by these buttons would start twice.
        describePolicy('openControls', {
            plan: (snapshot, applied = null) => {
                const height = findHeight(snapshot);
                return applied && Math.abs(applied.height - height) < 0.5 ? applied : { height };
            },
            // The mark last, so that no rule matches without its value.
            toOperations: ({ height }) => [
                { target: 'player', kind: 'property', name: '--ynv-player-height', value: `${height}px` }, mark('open-controls')
            ],
            findFailure: ({ touchControls }) => (touchControls.isFolded && !touchControls.isFullscreenShown ? 'not-effective' : null)
        }),
        // Also on the page, which has the explanations of its own buttons outside of the player.
        describePolicy('buttonHints', { toOperations: () => [mark('button-hints'), { ...mark('button-hints'), target: 'page' }] }),
        describePolicy('theatreButton', { findMore: findOtherThanUpright, toOperations: () => [mark('theatre-button')] }),
        // The button that unfolds the rest, where nothing would come, or the switch for autoplay
        // alone, which is there itself then: touch-controls.css shows the others without it, and
        // what the page does not offer now stays hidden. Whatever is not known counts as
        // something that comes.
        describePolicy('expandButton', {
            findMore: findUnfolding,
            plan: ({ touchControls }, applied = null) => {
                const kind = touchControls.unfolds === 0 ? 'on' : 'autoplay';
                return applied?.kind === kind ? applied : { kind };
            },
            toOperations: ({ kind }) => [mark('expand-button', kind)]
        })
    ]);

    const api = { POLICIES, findBlock, describeScope };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewTouchControlsPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
