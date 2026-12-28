// Leaves fullscreen when a finger has clearly been drawn down over the picture, by the
// standard API of the browser and nothing else. The touches are only looked at: none is
// stopped, sent or repeated, so a tap, two taps and the seek bar do what they always do.
//
// The page has a swipe of its own that leaves fullscreen, and does not ask where it began: one
// over its settings, beside them or from a button ends it too. That swipe is recognized above
// the player, from the pointerdown that comes up from there. Just that event is not passed on
// beyond the player when it began on such a place, in fullscreen and by a finger. What is in the
// player has had it by then, no default is prevented, and all other events go their way.
//
// While the finger moves only its two coordinates are kept. What is under it is asked for once,
// when it comes down, and the page is never measured for it. Nothing is watched beyond that
// one touch, and it ends with the finger, whatever becomes of it.
(function (global) {
    const FEATURE = 'swipeExit';
    const RULE = Object.freeze({
        share: 0.12, least: 48, // how far down: a part of the screen, and never less than this
        slope: 1.5, // how much more down than to the side
        back: 0.8, // of the farthest point, where the finger has to end
        edge: 24, // from here on down at the upper edge: a touch there belongs to the system
        still: 10, rest: 500 // held in one place for so long it is another gesture of the page
    });
    // Where a swipe is never meant for the picture. On what this does not know, as an
    // advertisement or another look of the player, the page's own swipe stays what it is.
    const NOT_THE_PICTURE = Object.freeze(['menu-open', 'seeking', 'on-control', 'on-list', 'not-of-the-page']);
    // A browser that refuses is not asked again and again: not until fullscreen begins anew.
    const MAX_REFUSALS = 2;

    // For as long as the page is in fullscreen, whatever is open there and however it is held.
    function findBlock({ fullscreen, touchControls }) {
        if (fullscreen.state !== 'DOCUMENT') return 'not-in-fullscreen';
        if (!touchControls.isTouch) return 'no-touch-input';
        return touchControls.isKnown ? null : 'unknown-look';
    }

    // Why a touch that has ended is none, or null. x and y: how far it has gone.
    function findDoubt({ x, y, farthest, height }) {
        if (y < Math.max(RULE.least, height * RULE.share)) return 'too-short';
        if (y < Math.abs(x) * RULE.slope) return 'too-slanted';
        return y < farthest * RULE.back ? 'taken-back' : null;
    }

    // onSwipe(result, detail) is for diagnosis: how each touch was judged.
    function createSwipeExit({ window, lifecycle, adapter, onSwipe = null }) {
        const { document } = window;
        const isPossible = typeof document.exitFullscreen === 'function';
        let isAllowed = false; // by the last measurement
        let touch = null; // the one that may become a swipe
        let isAsked = false; // the browser has not answered yet
        let refusals = 0;
        const counts = { left: 0, refused: 0, kept: 0 };
        let guarded = null; // { nodeId, detach } while the player is guarded
        let isKept = false; // the first finger that is down began beside the picture
        const tell = (result, detail = null) => {
            if (onSwipe) lifecycle.report(() => onSwipe(result, detail));
        };
        const drop = (reason) => {
            if (touch) tell(reason);
            touch = null;
        };
        const readSize = () => `${window.innerWidth}x${window.innerHeight}`;

        // Another finger goes with the first one: alone it would be a swipe for the page.
        function keepFromPage(event) {
            if (event.pointerType !== 'touch' || !event.isTrusted || !document.fullscreenElement) return;
            if (event.isPrimary) isKept = NOT_THE_PICTURE.includes(adapter.describeSwipeStart(event).block);
            if (!isKept) return;
            event.stopPropagation();
            counts.kept += 1;
            tell('kept-from-page');
        }

        function unguard() {
            guarded?.detach();
            guarded = null;
            isKept = false;
        }

        function guard({ elements }) {
            if (isAllowed && guarded?.nodeId === elements.player.nodeId) return;
            unguard();
            const player = isAllowed ? adapter.resolve('player') : null;
            if (player) guarded = { nodeId: player.nodeId, detach: lifecycle.listen(player.element, 'pointerdown', keepFromPage, { passive: true }) };
        }

        function begin(event) {
            // Another finger ends it, and what is left of them begins nothing.
            if (event.touches.length !== 1) return drop('more-fingers');
            touch = null;
            if (!event.isTrusted || !isPossible || !isAllowed || isAsked || refusals >= MAX_REFUSALS) return undefined;
            const [{ clientX, clientY }] = event.touches;
            const stage = document.fullscreenElement;
            if (!stage) return undefined;
            const { block, player } = clientY < RULE.edge ? { block: 'upper-edge' } : adapter.describeSwipeStart(event);
            if (block) return tell(block);
            touch = { from: [clientX, clientY], at: event.timeStamp, x: 0, y: 0, farthest: 0, hasMoved: false, stage, player, size: readSize(), height: window.innerHeight };
            return undefined;
        }

        function follow({ touches: [finger], timeStamp }) {
            touch.x = finger.clientX - touch.from[0];
            touch.y = finger.clientY - touch.from[1];
            touch.farthest = Math.max(touch.farthest, touch.y);
            if (touch.hasMoved || Math.hypot(touch.x, touch.y) < RULE.still) return;
            touch.hasMoved = true;
            if (timeStamp - touch.at > RULE.rest) drop('held');
        }

        function end(event) {
            if (!touch) return;
            if (event.touches.length > 0) {
                drop('more-fingers');
                return;
            }
            // It never moves without a word, but where it ends is told once more.
            if (event.changedTouches?.length) follow({ touches: event.changedTouches, timeStamp: event.timeStamp });
            const swipe = touch;
            touch = null; // whatever comes now, this one is over
            if (!swipe?.hasMoved) return; // a tap, or held
            const doubt = findDoubt(swipe) ?? findChange(swipe);
            tell(doubt ?? 'swiped', { x: Math.round(swipe.x), y: Math.round(swipe.y), ms: Math.round(event.timeStamp - swipe.at) });
            if (!doubt) leave();
        }

        // Turned, left, another player or something else in it since the finger came down.
        function findChange({ stage, size, player }) {
            if (document.fullscreenElement !== stage) return 'no-longer-in-fullscreen';
            if (readSize() !== size) return 'other-size';
            const now = adapter.describeSwipeEnd();
            if (now.player !== player) return 'other-player';
            return now.block; // the menu has been opened, or the page moves along its bar
        }

        function answered(isLeft) {
            isAsked = false;
            if (isLeft) counts.left += 1;
            else {
                counts.refused += 1;
                refusals += 1;
            }
            tell(isLeft ? 'left' : 'refused');
        }

        // Once for each swipe. Older browsers answer with nothing.
        function leave() {
            isAsked = true;
            let answer;
            try {
                answer = document.exitFullscreen();
            } catch {
                answered(false);
                return;
            }
            Promise.resolve(answer).then(() => answered(true), () => answered(false));
        }

        const options = { capture: true, passive: true };
        lifecycle.listen(document, 'touchstart', begin, options);
        lifecycle.listen(document, 'touchmove', (event) => {
            if (!touch) return;
            if (event.touches.length === 1) follow(event);
            else drop('more-fingers');
        }, options);
        lifecycle.listen(document, 'touchend', end, options);
        lifecycle.listen(document, 'touchcancel', () => drop('cancelled'), options);
        lifecycle.subscribe({
            context({ fullscreen }) {
                if (fullscreen === 'DOCUMENT') return;
                isAllowed = false;
                refusals = 0;
                unguard();
                drop('no-longer-in-fullscreen');
            },
            result({ snapshot, featureApplicability, eligibility }) {
                isAllowed = featureApplicability[FEATURE] === 'APPLICABLE' && eligibility[FEATURE].state === 'ELIGIBLE';
                guard(snapshot);
            },
            // Another video, another page, or this feature has failed.
            release() {
                isAllowed = false;
                unguard();
                drop('released');
            }
        });

        return { getStatus: () => ({ ...counts, isAllowed, isAsked, isFollowing: touch !== null, isGuarded: guarded !== null }) };
    }

    const api = { FEATURE, RULE, NOT_THE_PICTURE, MAX_REFUSALS, findBlock, findDoubt, createSwipeExit };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSwipeExit = api;
})(typeof window !== 'undefined' ? window : globalThis);
