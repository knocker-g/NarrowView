// Every correction there is, and how they are connected to one runtime. The product
// (content.js) and the trial build (trial/trial.js) both use this, so that what was
// tried on a device is what ships. One works in fullscreen, the others outside of it.
(function (global) {
    const load = (file, name) => (typeof require === 'function' ? require(file) : global[`YouTubeNarrowView${name}`]);
    const { createLedger } = load('./mutation-ledger.js', 'MutationLedger');
    const { createMutationController } = load('./mutation-controller.js', 'MutationController');
    const { createSettledCorrection } = load('./settled-correction.js', 'SettledCorrection');
    const { createFullscreenVideo } = load('./fullscreen-video.js', 'FullscreenVideo');
    const { createChatFit } = load('./chat-fit.js', 'ChatFit');
    const wait = load('./entry-wait.js', 'EntryWait');
    const video = load('./fullscreen-video-policy.js', 'FullscreenVideoPolicy');
    const column = load('./watch-column-policy.js', 'WatchColumnPolicy');
    const chat = load('./chat-fit-policy.js', 'ChatFitPolicy');
    const { POLICIES: details } = load('./watch-details-policy.js', 'WatchDetailsPolicy');
    const landscape = load('./landscape-cards-policy.js', 'LandscapeCardsPolicy');

    const TAP_EVENTS = Object.freeze(['pointerdown', 'pointercancel', 'click']);
    // What the adapter has to read, and what the lifecycle has to decide, for them.
    const ADAPTER_OPTIONS = Object.freeze({ readsColumn: true, readsChat: true, readsDetails: true });
    const POLICIES = Object.freeze(Object.fromEntries(
        [video, column, chat, ...details, landscape, wait].map(({ FEATURE, findBlock }) => [FEATURE, findBlock])));

    const findOutOfScope = ({ fullscreen }) => (fullscreen === 'NONE' ? null : `fullscreen-${fullscreen}`);

    // report is for diagnosis; the product passes none. probe(name, detail) and
    // beforeSettle() hear of all corrections, column and chat hold the callbacks of
    // those two, and onTap(type, event, hit, estimate) follows what the user does.
    function connectCorrections({ window, lifecycle, adapter, report = {} }) {
        const { probe = null, beforeSettle = null, onTap = null } = report;
        const controller = createMutationController({ lifecycle, adapter, createLedger, probe });
        const connections = { window, lifecycle, adapter, controller, beforeSettle };
        const correct = (policy, options) => createSettledCorrection({
            ...connections, feature: policy.FEATURE, policy, findOutOfScope, ...options
        });

        const videoFit = createFullscreenVideo({ ...connections, policy: video, probe });
        const columnFit = correct(column, {
            ...report.column, probe: probe && ((detail) => probe('watch-column', detail))
        });
        const chatFit = createChatFit({ ...connections, ...report.chat, policy: chat, probe });
        for (const policy of [...details, landscape]) {
            correct(policy, { probe: probe && ((detail) => probe('watch-details', { feature: policy.FEATURE, ...detail })) });
        }
        const entryWait = wait.createEntryWait(connections);
        // Only listens: nothing is stopped, and what has been touched is told as one word.
        for (const type of TAP_EVENTS) {
            window.document.addEventListener(type, (event) => {
                const hit = adapter.describeTap(event);
                const estimate = entryWait.tapped(type, hit.on,
                    { pointerId: event.pointerId, isTouch: event.pointerType === 'touch' });
                onTap?.(type, event, hit, estimate);
            }, { capture: true, passive: true });
        }
        return { controller, videoFit, columnFit, chatFit, entryWait };
    }

    const api = { ADAPTER_OPTIONS, POLICIES, connectCorrections };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewCorrections = api;
})(typeof window !== 'undefined' ? window : globalThis);
