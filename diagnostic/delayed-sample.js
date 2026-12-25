// Diagnostic build only. Takes one extra measurement some time after a
// fullscreen, chat, playlist, rotation or input transition, because the last
// event can arrive before an animation ends. One timer at most; a delayed
// sample never schedules another one.
(function (global) {
    const DELAY_MS = 700;

    function createDelayedSampler({ window, lifecycle, adapter, diagnostics, delayMs = DELAY_MS }) {
        const stats = { delayMs, scheduled: 0, rearmed: 0, taken: 0, expired: 0 };
        let previous = null;
        let timer = null;
        let pending = null; // the transition waiting for its sample
        let sampling = null; // the transition whose sample was requested

        function clear() {
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
            pending = null;
        }

        function expire() {
            if (pending || sampling) stats.expired += 1;
            clear();
            sampling = null;
        }

        function arm(transition) {
            clear();
            pending = transition;
            // guard() drops the callback once the target or generation is gone.
            timer = window.setTimeout(lifecycle.guard(() => {
                timer = null;
                if (pending !== transition) return;
                if (adapter.readIdentity().frameKey !== transition.frame) {
                    expire();
                    return;
                }
                pending = null;
                // An unprocessed event may turn this into a new transition.
                sampling = { ...transition, mixed: lifecycle.getStatus().framePending };
                diagnostics.markNext('DELAYED');
                lifecycle.requestMeasure('delayed-sample');
            }), delayMs);
        }

        function onResult() {
            const next = diagnostics.getSamplingKeys();
            const before = previous;
            const taken = sampling;
            previous = next;
            sampling = null;
            if (taken) {
                stats.taken += 1;
                if (!taken.mixed || next.state === before.state) return;
            }
            if (!before) return;
            if (next.state !== before.state) {
                if (pending) stats.expired += 1; // superseded by this transition
                stats.scheduled += 1;
                arm(next);
            } else if (next.geometry !== before.geometry && (pending || next.fullscreen)) {
                // Still moving: wait again instead of adding a second timer.
                if (pending) stats.rearmed += 1;
                else stats.scheduled += 1;
                arm(next);
            }
        }

        function onRelease() {
            expire();
            previous = null;
        }

        const unsubscribe = lifecycle.subscribe({ result: onResult, release: onRelease });
        diagnostics.setSampling(() => ({ ...stats, pending: pending !== null || sampling !== null }));

        return {
            destroy() {
                unsubscribe();
                onRelease();
            }
        };
    }

    const api = { DELAY_MS, createDelayedSampler };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewDelayedSample = api;
})(typeof window !== 'undefined' ? window : globalThis);
