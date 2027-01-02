// Event-driven lifecycle. Owns listeners, observers, the single pending frame
// and the generation counter. Read-only: it publishes snapshots, nothing else.
// An optional probe(name, detail) receives diagnostics, and optional signals
// ({ target, type, name, accepts }) add re-measure triggers. policies maps a
// feature to policy(snapshot). The product passes no probe.
(function (global) {
    // Videos on which a feature may fail before it is left out until the page is reloaded.
    const MAX_FAILED_VIDEOS = 3;
    // After these the page can have another width.
    const WINDOW_EVENTS = new Set(['resize', 'orientation-change', 'visual-viewport-resize', 'fullscreenchange', 'resume']);

    // Whatever fails together is released together: a subscriber on its own, or
    // everything of one feature (createScope).
    // isReadingError(error): the page could not be read, which is not its fault.
    const createOwner = (name = null, undo = null, isReadingError = () => false) => ({
        name, undo, isReadingError, members: new Set(), removers: new Set(), failedIn: null, failedVideos: new Set(),
        isConnected: true, isRetired: false, isWithdrawn: false
    });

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
        let isMenuOnly = false; // since the last measurement nothing else was told
        let listeners = [];
        let mutationObservers = [];
        let mutationTargets = [];
        let resizeObserver = null;
        const resizeTargets = new Set();
        const owners = new Map(); // subscriber -> its owner, in the order they came
        const scopes = new Map(); // name of a feature -> its owner
        const failures = { context: 0, result: 0, release: 0, callback: 0, policy: 0, report: 0 };
        let releaseQueue = null; // subscribers of the release that is running
        let isWholeRelease = false; // that one has become one of everything
        let asked = null; // delay -> what is to run after it, while a result is told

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

        // After a failure it is left out until the next generation, so that a broken
        // feature cannot apply and undo in a loop.
        const isOut = (owner) => owner.isRetired || owner.failedIn === generation;

        // One video counts once, however often it fails there or is returned to. Only
        // what has thrown gets here: not applicable, not there yet or not measured is
        // an answer, not a failure.
        function countFailure(owner) {
            const videoId = context?.page.videoId;
            if (!owner.name || !videoId || owner.isRetired) return;
            owner.failedVideos.add(videoId);
            if (owner.failedVideos.size < MAX_FAILED_VIDEOS) return;
            owner.isRetired = true;
            report(() => window.console?.error(`YouTubeNarrowView: FEATURE_RETIRED:${owner.name}`));
        }

        // Fixed codes only: a raw error may contain page data.
        function fail(owner, name, error) {
            failures[name] += 1;
            const feature = owner.name ? { feature: owner.name } : {};
            report(() => probe?.('subscriber-failure', { code: 'SUBSCRIBER_FAILED', notification: name, ...feature }));
            report(() => window.console?.error(`YouTubeNarrowView: SUBSCRIBER_FAILED:${[name, ...Object.values(feature)].join(':')}`));
            // A page that cannot be read now can be at the next change.
            if (owner.isReadingError(error)) return;
            owner.failedIn = generation;
            countFailure(owner);
        }

        function deliver(subscriber, name, detail) {
            // One that was removed meanwhile is still told of the release that runs.
            const owner = owners.get(subscriber) ?? createOwner();
            try {
                subscriber[name]?.(detail);
                return true;
            } catch (error) {
                fail(owner, name, error);
                return false;
            }
        }

        // Reaches every given subscriber once. A release requested meanwhile
        // joins the running one; measurements requested meanwhile are ignored.
        // detail: { isNextVideo: true } when the watch page stays and gets another video.
        // Without it everything goes, also what does not depend on the video.
        function release(targets, detail) {
            if (releaseQueue) {
                targets.forEach((subscriber) => releaseQueue.add(subscriber));
                if (!detail) isWholeRelease = true;
                return;
            }
            isWholeRelease = false;
            releaseQueue = new Set(targets);
            // Also visits the subscribers added while it runs.
            for (const subscriber of releaseQueue) deliver(subscriber, 'release', detail);
            // Something has ended all of it meanwhile, and some had been told otherwise.
            if (detail && isWholeRelease) for (const subscriber of [...releaseQueue]) deliver(subscriber, 'release');
            releaseQueue = null;
        }

        // Takes back all of one owner, also when its own release is what fails.
        function withdraw(owner) {
            if (owner.isRetired) owner.isWithdrawn = true;
            release([...owner.members]);
            report(() => owner.undo?.());
        }

        // Retired by a failure that was told from inside its own work, or by the
        // controller: at the end of the next notification at the latest.
        function withdrawRetired() {
            for (const owner of scopes.values()) {
                if (owner.isRetired && !owner.isWithdrawn) withdraw(owner);
            }
        }

        const releaseAll = (detail) => release([...owners.keys()].filter((subscriber) => !owners.get(subscriber).isWithdrawn), detail);

        function notify(name, detail) {
            const startedIn = generation;
            for (const subscriber of [...owners.keys()]) {
                // A subscriber may have ended this target or removed another one.
                if (!isActive() || generation !== startedIn) return;
                const owner = owners.get(subscriber);
                if (!owner || isOut(owner)) continue;
                if (!deliver(subscriber, name, detail)) withdraw(owner);
            }
            withdrawRetired();
        }

        // Judging is done for a feature, not by it, but it is code of its own all the same.
        function failFaultyPolicies() {
            for (const name of featureCapability.findFaults(latest)) {
                const owner = scopes.get(name);
                if (!owner?.isConnected || isOut(owner)) continue;
                fail(owner, 'policy');
                withdraw(owner);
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

        // --- later checks ---

        function startTimer(tasks, delay) {
            tasks.timer = window.setTimeout(() => {
                const failed = [];
                for (const task of [...tasks]) {
                    if (!tasks.delete(task)) continue; // taken back by one before it
                    try {
                        task();
                    } catch (error) {
                        failed.push(error);
                    }
                }
                if (failed.length) throw failed[0];
            }, delay);
        }

        // Runs a guarded callback after a time and returns what takes it back. Whatever
        // several features ask for while one result is told has one timer, from the last
        // of them on. With one each, they ran out some milliseconds apart, on both sides
        // of a frame, and the page was measured twice for the same.
        function after(callback, delay) {
            const task = () => callback();
            const tasks = asked?.get(delay) ?? new Set();
            tasks.add(task);
            if (!asked) startTimer(tasks, delay);
            else asked.set(delay, tasks);
            return () => {
                tasks.delete(task);
                if (!tasks.size && tasks.timer !== undefined) window.clearTimeout(tasks.timer);
            };
        }

        function tellResult() {
            asked = new Map();
            try {
                notify('result', latest);
            } finally {
                const all = asked;
                asked = null;
                all.forEach((tasks, delay) => {
                    if (tasks.size) startTimer(tasks, delay);
                });
            }
        }

        // --- target-scoped resources ---

        function disconnectMutationObservers() {
            mutationObservers.forEach((observer) => observer.disconnect());
            mutationObservers = [];
            mutationTargets = [];
        }

        function releaseTarget(detail) {
            if (pendingFrame !== null) window.cancelAnimationFrame(pendingFrame);
            pendingFrame = null;
            disconnectMutationObservers();
            resizeObserver?.disconnect();
            resizeObserver = null;
            resizeTargets.clear();
            latest = null;
            releaseAll(detail);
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
                    const relevant = records.filter(adapter.isRelevantMutation);
                    if (relevant.length) signal('mutation', { isMenu: Boolean(adapter.isMenuMutation) && relevant.every(adapter.isMenuMutation) });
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
                const isNextVideo = navigated && observing && context.observing; // only a watch page is observed
                releaseTarget(isNextVideo ? { isNextVideo } : undefined);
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

        const inOnePass = adapter.inOnePass ?? ((work) => work()); // sharing is all it adds

        function measure() {
            if (evaluateContext('frame')) schedule();
            else inOnePass(measureOnce);
        }

        function measureOnce() {
            const isMenu = isMenuOnly && latest !== null;
            isMenuOnly = true;
            // Observe before measuring so no change falls between the two.
            if (!isMenu) {
                syncMutationObservers();
                syncResizeObserver();
            }
            probe?.('measure-start');
            const snapshot = layoutSnapshot.createSnapshot({
                page: context.page, generation, revision, readings: adapter.read({ isMenuOnly: isMenu })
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
            failFaultyPolicies();
            tellResult();
        }

        function flush() {
            try {
                measure();
            } catch (error) {
                report(() => probe?.('failure', error));
                // Without a valid measurement nothing may stay applied.
                latest = null;
                releaseAll();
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

        // isMenu: only the settings menu is concerned, so the rest need not be read again.
        function invalidate(cause, { isMenu = false } = {}) {
            if (!isActive() || releaseQueue) return;
            isMenuOnly &&= isMenu;
            revision += 1;
            // The next frame evaluates all of it again, before anything is painted. Until
            // then only another page, fullscreen or window matters. The first two are told
            // without a layout, and the last one has events of its own.
            const isSame = context?.observing && !WINDOW_EVENTS.has(cause) && isPageInSync() &&
                adapter.readFullscreenKind() === context.fullscreen;
            if (!isSame) evaluateContext(cause);
            schedule();
        }

        function signal(event, scope) {
            probe?.('event', event);
            invalidate(event, scope);
        }

        // Measures once more, for changes no event reports. Returns whether a measurement is coming.
        function requestMeasure(name, scope) {
            signal(name, scope);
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
        // release(detail): the target is gone; undo everything that depends on it.
        // One that throws gets its own release() and is left out until the next target.
        function subscribeFor(owner, subscriber) {
            owners.set(subscriber, owner);
            owner.members.add(subscriber);
            return () => {
                owner.members.delete(subscriber);
                return owners.delete(subscriber);
            };
        }

        const subscribe = (subscriber) => subscribeFor(createOwner(), subscriber);

        // Returns a function that takes the listener away.
        function attach(target, type, listener, options) {
            target.addEventListener(type, listener, options);
            return () => target.removeEventListener(type, listener, options);
        }

        // The lifecycle as one feature gets it. What throws in its notifications, timers
        // and listeners ends in here: it is told as a code, the feature is released as a
        // whole, and the others and the event go on. undo() takes back what it has written.
        function createScope(name, { undo, isReadingError } = {}) {
            const owner = createOwner(name, undo, isReadingError);
            scopes.set(name, owner);
            const protect = (callback) => (...args) => {
                if (isOut(owner)) return undefined;
                try {
                    return callback(...args);
                } catch (error) {
                    fail(owner, 'callback', error);
                    withdraw(owner);
                    return undefined;
                }
            };
            return {
                getCurrent, findStaleField, getStatus, requestMeasure, report, after,
                guard: (callback) => guard(protect(callback)),
                subscribe: (subscriber) => subscribeFor(owner, subscriber),
                listen(target, type, listener, options) {
                    const detach = attach(target, type, protect(listener), options);
                    const remove = () => {
                        owner.removers.delete(remove);
                        detach();
                    };
                    owner.removers.add(remove);
                    return remove;
                },
                // For a failure that was dealt with, but is one, as a write that threw.
                noteFailure: () => countFailure(owner),
                // It could not be connected: nothing of the attempt stays.
                abandon() {
                    owner.isConnected = false;
                    [...owner.removers].reverse().forEach((remove) => remove());
                    owner.members.forEach((subscriber) => owners.delete(subscriber));
                    owner.members.clear();
                    report(() => window.console?.error(`YouTubeNarrowView: FEATURE_NOT_CONNECTED:${name}`));
                }
            };
        }

        const describeScopes = () => Object.freeze(Object.fromEntries([...scopes].map(([name, owner]) => [name, Object.freeze({
            state: !owner.isConnected ? 'NOT_CONNECTED' : owner.isRetired ? 'RETIRED' : isOut(owner) ? 'FAILED_HERE' : 'CONNECTED',
            failedVideos: owner.failedVideos.size
        })])));

        const getStatus = () => Object.freeze({
            running,
            suspended,
            ...describeContext(),
            pageInSync: isPageInSync(),
            failures: Object.freeze({ ...failures }),
            features: describeScopes(),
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
            const options = { capture, passive: true }; // they only look
            target.addEventListener(type, listener, options);
            listeners.push(() => target.removeEventListener(type, listener, options));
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

        return {
            start, destroy, guard, getCurrent, findStaleField, getStatus, subscribe, requestMeasure,
            listen: attach, createScope, after
        };
    }

    const api = { MAX_FAILED_VIDEOS, createLifecycle };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewLifecycle = api;
})(typeof window !== 'undefined' ? window : globalThis);
