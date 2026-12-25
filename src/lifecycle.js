// Event-driven lifecycle. Owns listeners, observers, the single pending frame
// and the generation counter. Read-only: it publishes snapshots, nothing else.
// An optional probe(name, detail) receives diagnostics, and optional signals
// ({ target, type, name, accepts }) add re-measure triggers. policies maps a
// feature to policy(snapshot). The product passes no probe.
(function (global) {
    function createLifecycle({
        window, adapter, pageTarget, layoutSnapshot, featureCapability,
        narrowMaxWidthPx = pageTarget.NARROW_MAX_WIDTH_PX, probe = null, signals = [], policies = {}
    }) {
        let running = false;
        let suspended = false;
        // Never reset, so callbacks from before a restart stay invalid.
        let generation = 0;
        let revision = 0;
        let context = null;
        let pendingFrame = null;
        let latest = null;
        let listeners = [];
        let mutationObservers = [];
        let mutationTargets = [];
        let resizeObserver = null;
        const resizeTargets = new Set();
        const subscribers = new Set();
        // subscriber -> generation in which it failed. It is left out until the
        // next one, so that a broken feature cannot apply and undo in a loop.
        const failedIn = new Map();
        const failures = { context: 0, result: 0, release: 0, report: 0 };
        let releaseQueue = null; // subscribers of the release that is running

        const isActive = () => running && !suspended;

        // --- notifications: one subscriber's failure never reaches another ---

        // A report that fails is only counted; the count is in getStatus().
        function report(send) {
            try {
                send();
            } catch {
                failures.report += 1;
            }
        }

        // Fixed codes only: a raw error may contain page data.
        function deliver(subscriber, name, detail) {
            try {
                subscriber[name]?.(detail);
                return true;
            } catch {
                failures[name] += 1;
                failedIn.set(subscriber, generation);
                report(() => probe?.('subscriber-failure', { code: 'SUBSCRIBER_FAILED', notification: name }));
                report(() => window.console?.error(`YouTubeNarrowView: SUBSCRIBER_FAILED:${name}`));
                return false;
            }
        }

        // Reaches every given subscriber once. A release requested meanwhile
        // joins the running one; measurements requested meanwhile are ignored.
        function release(targets) {
            if (releaseQueue) {
                targets.forEach((subscriber) => releaseQueue.add(subscriber));
                return;
            }
            releaseQueue = new Set(targets);
            // Also visits the subscribers added while it runs.
            for (const subscriber of releaseQueue) deliver(subscriber, 'release');
            releaseQueue = null;
        }

        function notify(name, detail) {
            const startedIn = generation;
            for (const subscriber of [...subscribers]) {
                // A subscriber may have ended this target or removed another one.
                if (!isActive() || generation !== startedIn) return;
                if (!subscribers.has(subscriber) || failedIn.get(subscriber) === generation) continue;
                if (!deliver(subscriber, name, detail)) release([subscriber]);
            }
        }

        // --- generation tokens for asynchronous work ---

        const capture = () => Object.freeze({ generation, targetKey: context?.page.targetKey ?? null });

        function isCurrent(token) {
            return isActive() && token.generation === generation &&
                token.targetKey === (context?.page.targetKey ?? null);
        }

        // Wraps a callback so that it does nothing once its target is gone.
        function guard(callback) {
            const token = capture();
            return (...args) => {
                if (isCurrent(token)) return callback(...args);
                probe?.('stale-callback');
                return undefined;
            };
        }

        // --- target-scoped resources ---

        function disconnectMutationObservers() {
            mutationObservers.forEach((observer) => observer.disconnect());
            mutationObservers = [];
            mutationTargets = [];
        }

        function releaseTarget() {
            if (pendingFrame !== null) window.cancelAnimationFrame(pendingFrame);
            pendingFrame = null;
            disconnectMutationObservers();
            resizeObserver?.disconnect();
            resizeObserver = null;
            resizeTargets.clear();
            latest = null;
            release([...subscribers]);
        }

        function syncMutationObservers() {
            const next = adapter.getMutationTargets();
            const unchanged = next.length === mutationTargets.length &&
                next.every(({ target }, index) => target === mutationTargets[index].target);
            if (unchanged) return;
            disconnectMutationObservers();
            mutationTargets = next;
            // One observer per entry: observing a node twice with the same
            // observer would replace its options.
            mutationObservers = next.map(({ target, options }) => {
                const observer = new window.MutationObserver(guard((records) => {
                    if (records.some(adapter.isRelevantMutation)) signal('mutation');
                }));
                observer.observe(target, options);
                return observer;
            });
        }

        function syncResizeObserver() {
            if (!window.ResizeObserver) return; // window / viewport events still apply
            resizeObserver ??= new window.ResizeObserver(guard(() => signal('element-resize')));
            const next = new Set(adapter.getResizeTargets());
            for (const target of [...resizeTargets]) {
                if (next.has(target)) continue;
                resizeObserver.unobserve(target);
                resizeTargets.delete(target);
            }
            for (const target of next) {
                if (resizeTargets.has(target)) continue;
                resizeTargets.add(target);
                resizeObserver.observe(target);
            }
        }

        // --- evaluation ---

        function evaluateContext(cause) {
            const page = pageTarget.classifyPage(window.location.href);
            const clientViewport = adapter.readClientViewport();
            const viewportClass = pageTarget.classifyViewport(clientViewport, narrowMaxWidthPx);
            const fullscreen = adapter.readFullscreenKind();
            // An undecided viewport is still observed (read-only). A wide one is
            // only observed in fullscreen, which has features of its own.
            const observing = page.state === pageTarget.PAGE.WATCH &&
                (viewportClass !== pageTarget.VIEWPORT.WIDE || pageTarget.isFullscreen(fullscreen));
            const navigated = Boolean(context) && (context.page.state !== page.state ||
                context.page.targetKey !== page.targetKey);
            const changed = !context || navigated || context.observing !== observing;
            if (changed) {
                releaseTarget();
                if (!isActive()) return true; // a subscriber destroyed the runtime
                generation += 1;
            }
            context = {
                page,
                viewportClass,
                viewportReason: pageTarget.explainViewport(clientViewport, narrowMaxWidthPx),
                fullscreen,
                observing,
                applicability: pageTarget.evaluateApplicability(page, viewportClass, fullscreen),
                watchApplicability: pageTarget.evaluateWatchApplicability(page, fullscreen),
                fullscreenApplicability: pageTarget.evaluateFullscreenApplicability(page, fullscreen)
            };
            if (changed) probe?.('context', { cause, navigated, status: describeContext() });
            // The raw key stays with in-process subscribers; status and probe omit it.
            notify('context', { ...describeContext(), targetKey: page.targetKey });
            return changed || !isActive();
        }

        function measure() {
            if (evaluateContext('frame')) {
                schedule();
                return;
            }
            // Observe before measuring so no change falls between the two.
            syncMutationObservers();
            syncResizeObserver();
            probe?.('measure-start');
            const snapshot = layoutSnapshot.createSnapshot({
                page: context.page, generation, revision, readings: adapter.read()
            });
            const { applicability, watchApplicability, fullscreenApplicability, viewportReason } = context;
            const featureApplicability = featureCapability.resolveApplicability({
                page: applicability, watch: watchApplicability, fullscreen: fullscreenApplicability
            });
            const capabilities = featureCapability.evaluateCapabilities(snapshot);
            latest = Object.freeze({
                snapshot,
                capabilities,
                applicability,
                featureApplicability,
                eligibility: featureCapability.evaluateEligibility({
                    snapshot, capabilities, featureApplicability, viewportReason, policies
                })
            });
            probe?.('measured', latest);
            notify('result', latest);
        }

        function flush() {
            try {
                measure();
            } catch (error) {
                report(() => probe?.('failure', error));
                // Without a valid measurement nothing may stay applied.
                latest = null;
                release([...subscribers]);
                throw error;
            }
        }

        function schedule() {
            if (!isActive() || !context.observing || pendingFrame !== null) return;
            const token = capture();
            pendingFrame = window.requestAnimationFrame(() => {
                // A stale callback must not clear the newer pending frame.
                if (!isCurrent(token)) {
                    probe?.('stale-callback');
                    return;
                }
                pendingFrame = null;
                flush();
            });
        }

        function invalidate(cause) {
            if (!isActive() || releaseQueue) return;
            revision += 1;
            evaluateContext(cause);
            schedule();
        }

        function signal(event) {
            probe?.('event', event);
            invalidate(event);
        }

        // Measures once more, for changes no event reports. Returns whether a measurement is coming.
        function requestMeasure(name) {
            signal(name);
            return pendingFrame !== null;
        }

        // --- consumer API ---

        function findStaleField(snapshot) {
            if (!isActive() || !snapshot) return 'unavailable';
            return layoutSnapshot.findStaleField(snapshot, {
                generation,
                revision,
                targetKey: pageTarget.classifyPage(window.location.href).targetKey,
                ...adapter.readIdentity()
            });
        }

        // The latest result, or null when anything it was measured from changed.
        const getCurrent = () => (latest && findStaleField(latest.snapshot) === null ? latest : null);

        function describeContext() {
            return {
                generation,
                revision,
                pageState: context?.page.state ?? null,
                pageReason: context?.page.reason ?? null,
                viewportClass: context?.viewportClass ?? null,
                viewportReason: context?.viewportReason ?? null,
                fullscreen: context?.fullscreen ?? null,
                applicability: context?.applicability ?? null,
                observing: context?.observing ?? false
            };
        }

        // False when the URL moved on without any event having reached us.
        function isPageInSync() {
            if (!context) return null;
            const live = pageTarget.classifyPage(window.location.href);
            return live.state === context.page.state && live.targetKey === context.page.targetKey;
        }

        // context(status): page / viewport evaluated. result(latest): new measurement.
        // release(): the target is gone; undo everything that depends on it.
        // One that throws gets its own release() and is left out until the next target.
        function subscribe(subscriber) {
            subscribers.add(subscriber);
            return () => {
                failedIn.delete(subscriber);
                return subscribers.delete(subscriber);
            };
        }

        const getStatus = () => Object.freeze({
            running,
            suspended,
            ...describeContext(),
            pageInSync: isPageInSync(),
            failures: Object.freeze({ ...failures }),
            framePending: pendingFrame !== null,
            staleField: latest ? findStaleField(latest.snapshot) : null,
            navigationSource: window.navigation ? 'navigation-api' : 'popstate-only'
        });

        // --- page-scoped listeners ---

        function listen(target, type, handler, name = type, accepts = null) {
            probe?.('listener', { name, available: Boolean(target) });
            if (!target) return;
            const listener = (event) => {
                if (!accepts || accepts(event)) handler(name);
            };
            // Capture is needed only for optional signals: media events do not bubble.
            const capture = Boolean(accepts);
            target.addEventListener(type, listener, capture);
            listeners.push(() => target.removeEventListener(type, listener, capture));
        }

        // pagehide may lead to the back/forward cache, so listeners are kept.
        function suspend(event) {
            probe?.('event', event);
            if (!isActive()) return;
            releaseTarget();
            generation += 1;
            context = null;
            suspended = true;
        }

        function resume(event) {
            probe?.('event', event);
            if (!running || !suspended) return;
            suspended = false;
            invalidate('resume');
        }

        function start() {
            if (running) return false;
            running = true;
            suspended = false;
            probe?.('start');
            // Navigation API is the standard signal for same-document navigation.
            listen(window.navigation, 'currententrychange', signal);
            listen(window, 'popstate', signal);
            listen(window, 'resize', signal);
            listen(window.screen?.orientation, 'change', signal, 'orientation-change');
            listen(window.visualViewport, 'resize', signal, 'visual-viewport-resize');
            listen(window.visualViewport, 'scroll', signal, 'visual-viewport-scroll');
            // Also needed while a wide page is not observed.
            listen(window.document, 'fullscreenchange', signal);
            signals.forEach(({ target, type, name, accepts }) => listen(target, type, signal, name, accepts));
            listen(window, 'pagehide', suspend);
            listen(window, 'pageshow', resume);
            invalidate('start');
            return true;
        }

        function destroy() {
            if (!running) return false;
            releaseTarget();
            listeners.forEach((remove) => remove());
            listeners = [];
            generation += 1;
            context = null;
            running = false;
            suspended = false;
            return true;
        }

        return { start, destroy, guard, getCurrent, findStaleField, getStatus, subscribe, requestMeasure };
    }

    const api = { createLifecycle };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewLifecycle = api;
})(typeof window !== 'undefined' ? window : globalThis);
