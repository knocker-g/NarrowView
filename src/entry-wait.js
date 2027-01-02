// Tells on the entry of the closed chat that a tap may not work yet. The page takes
// back a click for a while after a touch elsewhere, and the entry keeps the end of its
// own touches to itself, so its click can look like one that belongs to that other
// place. How long is an estimate from what was observed, not a promise.
//
// Only looks and paints: no event is stopped, sent or repeated, nothing is disabled and
// no tap is kept back. There is no timer: the end is that of the animation in
// src/entry-wait.css, which shows nothing once it is over, whoever notices.
(function (global) {
    const isNode = typeof require === 'function';
    const { findScopeBlock } = isNode ? require('./watch-details-policy.js') : global.YouTubeNarrowViewWatchDetailsPolicy;
    const { findScope: findLandscapeScope } = isNode
        ? require('./landscape-cards-policy.js') : global.YouTubeNarrowViewLandscapeCardsPolicy;
    const { pickAccent } = isNode ? require('./surface-color.js') : global.YouTubeNarrowViewSurfaceColor;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const FEATURE = 'entryWait';
    const WAIT_MS = 2500; // observed on the page, and could change with it
    const MIN_LEFT_MS = 300; // less than this would only flicker
    const CLEAR_MS = 100; // an opening this long before the end speaks against the estimate
    const OPENING_MS = 3000; // later than this it may have another cause
    const EDGE_PX = 12; // stays free beside the text and the line
    const TEXT_PX = 124; // ten characters of 12px, and some room
    const MIN_LINE_PX = 16;
    const LINE_LIFT_PX = 4; // the line stays clear of the edge, if there is room
    const LINE_ROOM_PX = 8; // for the line and that
    const ENTRY = Object.freeze(['ENTRY_CARD', 'ENTRY_BUTTON']);

    // The portrait page, or a phone that is held sideways. Each has its own rules.
    function findPageBlock(snapshot) {
        const portrait = findScopeBlock(snapshot);
        const landscape = portrait && findLandscapeScope(snapshot);
        return landscape === 'not-landscape' ? portrait : landscape;
    }

    // Only for the one entry of the page's only chat, closed by its own mark, where the
    // whole card is the page's button.
    function findBlock(snapshot) {
        const scope = findPageBlock(snapshot);
        if (scope) return scope;
        const { chats, isChatCollapsed, isWhole, controls, isDisabled } = snapshot.parts.chatEntry;
        if (chats !== 1) return 'not-one-chat';
        const state = classifyChatState(snapshot);
        if (state !== 'NOT_DISPLAYED') return `chat:${state}`;
        if (!isChatCollapsed) return 'chat:not-collapsed';
        if (!isWhole) return 'entry-is-no-button';
        if (controls > 1) return 'other-controls';
        return isDisabled ? 'entry-disabled' : null;
    }

    // place: what adapter.readEntryPlace() tells. Null when nothing can be shown
    // without touching what the page shows itself.
    function planLook({ status, hasBackground, hasPseudo, hasLoose, isAnimated, heading }, isCalm) {
        if (status !== 'MEASURED') return null;
        const hasLine = !isCalm && !hasBackground && !isAnimated;
        const hasText = Boolean(heading) && !hasPseudo && !hasLoose && heading.height >= MIN_LINE_PX &&
            heading.end - heading.start - EDGE_PX - EDGE_PX >= TEXT_PX;
        return hasLine || hasText ? { hasLine, hasText } : null;
    }

    // From the lower edge of the entry to the line, which must not be cut off.
    const planLift = ({ roomBelow, cutBelow }) =>
        Math.round((cutBelow + (roomBelow - cutBelow >= LINE_ROOM_PX ? LINE_LIFT_PX : 0)) * 10) / 10;

    function toOperations({ hasLine, hasText }, place, left, turn) {
        const { isStatic, heading, color, right } = place;
        const operation = (kind, name, value) => ({ target: 'chatEntry', kind, name, value });
        const attribute = (name, value = 'active') => operation('attribute', `data-ynv-${name}`, value);
        const property = (name, value) => operation('property', `--ynv-wait-${name}`, value);
        return [
            property('time', `${Math.round(left)}ms`), property('share', String(Math.round((left / WAIT_MS) * 1000) / 1000)),
            property('color', color),
            ...(hasLine ? [
                property('accent', pickAccent(place)), property('lift', `${planLift(place)}px`), attribute('wait-line', turn)
            ] : []),
            ...(hasText ? [
                property('top', `${heading.top}px`), property('height', `${heading.height}px`),
                property('right', `${right - heading.end + EDGE_PX}px`),
                ...(isStatic ? [attribute('wait-base')] : []), attribute('wait-text', turn)
            ] : [])
        ];
    }

    function createEntryWait({ window, lifecycle, adapter, controller }) {
        const { document } = window;
        const now = () => window.performance.now();
        // The latest touch elsewhere: when its effect should end, which entry it was
        // compared with, and whether that was shown already. No event or node is kept.
        let touch = null;
        let shown = null; // { turn, width } while the marks are on the page
        let turn = 'b'; // another value starts the animation anew
        let down = null; // the latest touch on the entry
        let click = null; // { at } of a tap that should not have worked
        let stoppedOn = null; // the target on which the estimate was wrong
        const counts = { shown: 0, contradicted: 0, notShown: {} };

        // Another video is not stopped by what was seen on this one.
        const isStopped = () => stoppedOn !== null &&
            lifecycle.getCurrent()?.snapshot.identity.targetKey === stoppedOn;

        function removeMarks() {
            if (shown) controller.cleanup(FEATURE);
            shown = null;
        }

        // Never shown again for the same touch.
        function hide() {
            removeMarks();
            if (touch) touch.isDone = true;
        }

        function forget() {
            hide();
            touch = null;
        }

        function skip(reason) {
            hide();
            counts.notShown[reason] = (counts.notShown[reason] ?? 0) + 1;
        }

        // A chat that is still open can be closed in time.
        const canStillShow = (reason) => /^chat:|^entry-disabled$/.test(reason);

        // Once for each touch. It waits for a measurement that is on its way.
        function show(result) {
            if (!touch || touch.isDone || !result) return;
            const { snapshot, eligibility } = result;
            const left = touch.until - now();
            if (left < MIN_LEFT_MS) return skip('too-late');
            if (snapshot.elements.chatEntry?.nodeId !== touch.entryId) return forget();
            if (snapshot.identity.targetKey === stoppedOn) return skip('stopped');
            const { state, reason } = eligibility[FEATURE];
            if (state !== 'ELIGIBLE' && canStillShow(reason)) return;
            if (state !== 'ELIGIBLE') return skip(reason);
            removeMarks(); // or its own paint would be taken for that of the page
            const place = adapter.readEntryPlace();
            const look = planLook(place, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true);
            if (!look) return skip(place.status === 'MEASURED' ? 'no-place' : `place:${place.status}`);
            turn = turn === 'a' ? 'b' : 'a';
            const outcome = controller.apply(FEATURE, snapshot, toOperations(look, place, left, turn));
            if (outcome.state !== 'APPLIED') return skip(`not-written:${outcome.state}`);
            shown = { turn, width: snapshot.clientViewport.width };
            touch.isDone = true;
            counts.shown += 1;
        }

        // A real end of a touch that has reached the document, as the page itself sees it.
        function touchEnded(path) {
            const { relation, entryId } = adapter.relateToEntry(path);
            // On the entry itself, or on something around it, the click fits the touch.
            if (relation !== 'ELSEWHERE') return forget();
            touch = { until: now() + WAIT_MS, entryId, isDone: false };
            show(lifecycle.getCurrent());
        }

        const describe = () => ({ isShown: shown !== null, left: touch ? Math.round(touch.until - now()) : null });

        // What the user does on the entry. Returns what was estimated at that moment.
        function tapped(type, on, { pointerId, isTouch }) {
            const estimate = describe();
            if (type === 'pointerdown') {
                click = null;
                down = isTouch && ENTRY.includes(on) ? { pointerId } : null;
            } else if (type === 'pointercancel') {
                if (down?.pointerId === pointerId) down = null;
            } else {
                const isOfTouch = down !== null && (down.pointerId === pointerId || pointerId === undefined);
                click = isOfTouch && ENTRY.includes(on) && estimate.isShown && estimate.left >= CLEAR_MS ? { at: now() } : null;
                down = null;
            }
            return estimate;
        }

        function measured(result) {
            const { snapshot, eligibility } = result;
            const isOpen = classifyChatState(snapshot) === 'OPEN';
            if (click && now() - click.at > OPENING_MS) click = null;
            if (click && isOpen) {
                // It has worked although it was said not to: not to be told again.
                click = null;
                stoppedOn = snapshot.identity.targetKey;
                counts.contradicted += 1;
            }
            if (!touch) return;
            if (snapshot.elements.chatEntry?.nodeId !== touch.entryId) return forget();
            if (shown && shown.width !== snapshot.clientViewport.width) return forget();
            const { state, reason } = eligibility[FEATURE];
            if (state !== 'ELIGIBLE' && !canStillShow(reason)) return forget();
            if (shown && (state !== 'ELIGIBLE' || now() >= touch.until || !controller.isApplied(FEATURE))) hide();
            show(result);
        }

        function animationEnded({ animationName = '' }) {
            const [, own] = /^ynv-wait-(?:line|text)-([ab])$/.exec(animationName) ?? [];
            // The one before is cancelled when another one takes its place.
            if (own && own === shown?.turn) removeMarks();
        }

        lifecycle.listen(document, 'touchend', (event) => {
            if (event.isTrusted) touchEnded(event.composedPath());
        }, { passive: true });
        for (const type of ['animationend', 'animationcancel']) {
            lifecycle.listen(document, type, animationEnded, { passive: true });
        }
        // Timers and animations of a page in the background run differently.
        lifecycle.listen(document, 'visibilitychange', () => {
            if (document.visibilityState === 'hidden') forget();
        });
        lifecycle.subscribe({
            result: measured,
            release() {
                down = null;
                click = null;
                forget();
            }
        });

        return {
            tapped,
            getStatus: () => ({ ...counts, notShown: { ...counts.notShown }, isStopped: isStopped() })
        };
    }

    const api = { FEATURE, WAIT_MS, findBlock, planLook, createEntryWait };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewEntryWait = api;
})(typeof window !== 'undefined' ? window : globalThis);
