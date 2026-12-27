// The portrait chat correction: where it works, when it needs to hear about
// scrolling, and what it has to know about the scrolling. The rules are in
// chat-fit-policy.js, the procedure in settled-correction.js.
(function (global) {
    const { createSettledCorrection } = typeof require === 'function'
        ? require('./settled-correction.js') : global.YouTubeNarrowViewSettledCorrection;
    // Browser controls take less than this away, a keyboard more.
    const REST_SHARE = 0.9;
    // The user moves the page. Events of a finger inside of the chat stay there.
    const MANUAL_EVENTS = Object.freeze(['touchmove', 'wheel']);
    // The window loses the focus when a frame inside gets it, and gets it back.
    const FOCUS_EVENTS = Object.freeze(['blur', 'focus']);
    const PASSIVE = Object.freeze({ capture: true, passive: true });

    // probe('chat-fit', { state, reason }), onStage and onSample(snapshot, isApplied,
    // values) are for diagnosis. values: what was decided last, while applied.
    function createChatFit({
        policy, probe = null, onStage = null, onSample = null, beforeSettle = null, ...connections
    }) {
        const { window, lifecycle, adapter, controller } = connections;
        let isFollowing = false;
        let planned = null; // what the policy has decided last
        let restScroll = null; // where the page was before the keyboard opened
        let restHeight = null;
        let isSettled = false;
        let isManual = false;
        let manualListeners = []; // while the events of MANUAL_EVENTS are listened to
        let origin = null; // { y, seen }: where the last return has ended, and should have
        let isReturnRejected = false; // it has failed on this page

        const noteManual = () => { isManual = true; };
        function watchManual(isNeeded) {
            if (isNeeded === manualListeners.length > 0) return;
            isManual = false;
            manualListeners.forEach((remove) => remove());
            manualListeners = isNeeded ? MANUAL_EVENTS.map((type) => lifecycle.listen(window, type, noteManual, PASSIVE)) : [];
        }

        // Only a number is kept; nothing is measured. The browser scrolls for the
        // input after the visible height has changed.
        function noteScroll() {
            const { height } = window.visualViewport ?? {};
            if (restHeight !== null && height >= restHeight * REST_SHARE) restScroll = window.scrollY;
        }

        // The keyboard may be there before the focus is, or change its purpose.
        // Only asks for a measurement, which compares the focused element.
        function noteFocus() {
            noteScroll(); // the input begins here, also when no scroll event has told yet
            if (controller.isApplied(policy.FEATURE) && planned.covering) lifecycle.requestMeasure('focus-change');
        }

        const correction = createSettledCorrection({
            ...connections,
            feature: policy.FEATURE,
            policy: {
                ...policy,
                // From the last decision, not the last written one: the two differ
                // when a decision has the same result, as when a keyboard closes.
                plan(snapshot, applied) {
                    const wasOpening = Boolean(applied && planned.hold?.isOpening);
                    planned = policy.plan(snapshot, applied && planned,
                        { restScroll, isManual, isSettled, now: window.performance.now(), origin, isReturnRejected });
                    const isOpening = Boolean(planned.hold?.isOpening);
                    // Until the keyboard closes. What the user did before the typing
                    // is not part of it.
                    watchManual(planned.covering !== null);
                    if (isOpening && !wasOpening) isManual = false;
                    return planned;
                }
            },
            onStage,
            beforeSettle() {
                isSettled = true;
                beforeSettle?.();
            },
            findOutOfScope: ({ fullscreen }) => (fullscreen === 'NONE' ? null : `fullscreen-${fullscreen}`),
            probe: probe && ((detail) => probe('chat-fit', detail))
        });
        // Runs the steps of the return within this task, so nothing in between is
        // painted. Each one is checked. Tried once: when it does not work as it
        // should, the page stays where it is then, and is not held here again.
        function giveBack(snapshot) {
            const { steps, stop, to } = policy.toReturn(planned);
            const isWritten = (operations) =>
                ['APPLIED', 'UNCHANGED'].includes(controller.apply(policy.FEATURE, snapshot, operations).state);
            let failure = null;
            let isLast = false;
            try {
                const before = adapter.readPositions();
                for (const [index, step] of steps.entries()) {
                    isLast = index === steps.length - 1;
                    failure = isWritten(step)
                        ? policy.findReturnFailure(before, adapter.readPositions(), isLast ? to : before.scrollY) : 'interrupted';
                    if (failure) break;
                }
                if (failure && !isLast && isWritten(stop)) adapter.readPositions();
            } catch {
                failure = 'unreadable'; // reported as the outcome
            }
            planned = policy.withoutHold(planned, failure ?? 'returned');
            // What cannot be brought into order must not stay.
            if (!isWritten(policy.toOperations(planned))) controller.cleanup(policy.FEATURE);
            isReturnRejected = failure !== null;
            restScroll = window.scrollY;
            origin = failure ? null : { y: restScroll, seen: to };
        }

        const unsubscribe = lifecycle.subscribe({
            result({ snapshot }) {
                isSettled = false;
                // In fullscreen the parts of the page are not read, and nothing is applied here.
                if (!snapshot.chatStack) {
                    watchManual(false);
                    isFollowing = false;
                    return;
                }
                const isApplied = controller.isApplied(policy.FEATURE);
                if (!isApplied) watchManual(false);
                if (snapshot.visualViewport.status === 'MEASURED' && !policy.isCovered(snapshot)) {
                    restHeight = snapshot.visualViewport.height;
                    restScroll = snapshot.scroll.y;
                }
                if (isApplied && planned.hold?.isReturning) giveBack(snapshot);
                isFollowing = controller.isApplied(policy.FEATURE) && planned.isFollowing;
                onSample?.(snapshot, isApplied, isApplied ? planned : null);
            },
            release: forget
        });
        const listeners = [
            lifecycle.listen(window, 'scroll', noteScroll, PASSIVE),
            ...FOCUS_EVENTS.map((type) => lifecycle.listen(window, type, noteFocus))
        ];

        function forget() {
            isFollowing = false;
            // Where another page was says nothing about the next one.
            restScroll = null;
            restHeight = null;
            origin = null;
            isReturnRejected = false;
            watchManual(false);
        }

        return {
            getStatus: correction.getStatus,
            // Scrolling is of interest only while the height or position depends on it.
            isFollowing: () => isFollowing,
            destroy() {
                unsubscribe();
                listeners.forEach((remove) => remove());
                forget();
                correction.destroy();
            }
        };
    }

    const api = { createChatFit };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewChatFit = api;
})(typeof window !== 'undefined' ? window : globalThis);
