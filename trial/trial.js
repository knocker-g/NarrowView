// Trial build only: the corrections of the product (src/corrections.js) with a report
// of what they do, for the runtime that diagnostic/boot.js creates.
(function (window) {
    const { ADAPTER_OPTIONS, POLICIES, connectCorrections } = window.YouTubeNarrowViewCorrections;
    const column = window.YouTubeNarrowViewWatchColumnPolicy;
    const chat = window.YouTubeNarrowViewChatFitPolicy;
    const video = window.YouTubeNarrowViewFullscreenVideoPolicy;
    const { createControlReads } = window.YouTubeNarrowViewControlReads;
    const { createControlLog, exportControls } = window.YouTubeNarrowViewControlLog;
    const MEDIA_EVENTS = Object.freeze(['emptied', 'loadeddata', 'playing']);
    // What moves when the controls or their menu come and go.
    const MOVED_PARTS = Object.freeze(['bar', 'top', 'menu']);
    const MOVED_BY = Object.freeze(['opacity', 'visibility', 'transform', 'bottom']);
    // To compare the page with and without the corrections, without another build. Off
    // means that every rule says no: what was written is taken back by the same way as
    // always, and everything is still measured. That is not the same as an extension
    // that is turned off, and is told apart from it. A reload turns them on again.
    let isOff = false;
    const mode = () => (isOff ? 'OFF' : 'ON');
    const policies = Object.freeze(Object.fromEntries(Object.entries(POLICIES)
        .map(([name, findBlock]) => [name, (snapshot) => (isOff ? 'comparison-off' : findBlock(snapshot))])));
    let chatFit = null;
    let readDetails = null;
    let readBeforePanel = null;
    let pageCompare = null;
    let exportAll = null;
    let note = null;
    window.YouTubeNarrowViewTrial = {
        // Observes as much as the product: more would repair what is looked for.
        adapterOptions: { ...ADAPTER_OPTIONS, watchesMore: false },
        policies,
        // The chat follows the keyboard, also when the page is scrolled meanwhile.
        needsScroll: () => Boolean(chatFit?.isFollowing()),
        readPages: () => pageCompare?.readNow(),
        readDetails: () => readDetails?.(),
        readBeforePanel: () => readBeforePanel?.(),
        // The caller has to measure afterwards. Returns whether they are off now.
        toggleCorrections() {
            isOff = !isOff;
            note?.('corrections', mode());
            return isOff;
        },
        exportControls: (envelope) => exportAll(envelope),
        connect({ window: page, lifecycle, adapter, diagnostics, isOwnOverlay }) {
            // What came before a touch may matter for what becomes of it.
            const latest = { scroll: null, touchend: null };
            for (const type of Object.keys(latest)) {
                page.document.addEventListener(type, () => { latest[type] = page.performance.now(); }, { capture: true, passive: true });
            }
            const since = (type, now) => (latest[type] === null ? null : now - latest[type]);
            // Before the corrections, so that their decisions come after what they saw.
            let measured = null;
            const findStart = (snapshot) => (snapshot.fullscreen.state === 'DOCUMENT' ? video.findStartBlock(snapshot) : null);
            lifecycle.subscribe({
                result({ snapshot, eligibility }) {
                    measured = snapshot;
                    const { state, reason } = eligibility[video.FEATURE];
                    const gate = state === 'ELIGIBLE' ? null : reason;
                    diagnostics.recordTransition(snapshot, { binding: snapshot.targetBinding, gate, start: gate ? null : findStart(snapshot) });
                },
                release() { measured = null; }
            });
            for (const type of MEDIA_EVENTS) {
                page.document.addEventListener(type, ({ target }) => {
                    if (adapter.affectsGeometry(target)) diagnostics.recordMedia(type);
                }, { capture: true, passive: true });
            }
            // Asks the rules about the page as it is, and leaves the runtime alone.
            const compareLive = () => {
                if (!measured) return;
                const { domVideoId, ...readings } = adapter.read();
                const now = { ...measured, ...readings };
                const binding = domVideoId.status !== 'MEASURED' ? 'UNKNOWN' : domVideoId.value === measured.target.videoId ? 'MATCH' : 'MISMATCH';
                let gate = null;
                let start = null;
                try {
                    gate = binding === 'MATCH' ? policies[video.FEATURE](now) : `target-binding:${binding}`;
                    start = gate ? null : findStart(now);
                } catch {
                    gate = 'unreadable'; // something the rules need is gone; shown as such
                }
                const { pageInSync, framePending } = lifecycle.getStatus();
                const { state, reason, failedTrials, pending } = videoFit.getStatus();
                diagnostics.recordLive(now, { binding, gate, start }, {
                    pageInSync, framePending, correction: `${state}:${reason}`, failedTrials, timer: pending, marks: adapter.describeFitMarks()
                });
            };
            let uncorrected = null; // the page before the column was changed
            const corrections = connectCorrections({
                window: page, lifecycle, adapter,
                report: {
                    probe: diagnostics.probe,
                    beforeSettle: () => diagnostics.markNext('DELAYED'),
                    column: {
                        onRecheck: diagnostics.recordRecheck,
                        onStartCheck: (snapshot, reason) =>
                            diagnostics.recordStartCheck(column.describeStart(snapshot), reason),
                        onStage(stage, snapshot, reason, setting) {
                            if (stage === 'before') uncorrected = snapshot;
                            if (reason === 'controls-lost') {
                                const ids = column.findLostControls(uncorrected, snapshot);
                                diagnostics.recordLostControls(setting, ids, uncorrected.column.controls.boxes,
                                    snapshot.column.controls.boxes, adapter.describeControls(ids));
                            }
                            diagnostics.recordColumnStage(stage, snapshot, reason, {
                                fixed: adapter.readFixedBoxes(), clipped: adapter.readClippedRows(),
                                // Read before it is withdrawn.
                                ...(stage === 'after' && reason && { path: adapter.readColumnPath() })
                            }, setting);
                        }
                    },
                    chat: {
                        onStage: (stage, snapshot, reason) =>
                            diagnostics.recordChatStage(stage, snapshot, reason, adapter.readChatSpacing()),
                        onSample: (snapshot, isApplied, values) =>
                            diagnostics.recordChatSample(snapshot, isApplied, chat.isCovered(snapshot), values)
                    },
                    onTap(type, event, hit, estimate) {
                        const now = page.performance.now();
                        diagnostics.recordTap(type, hit, now - event.timeStamp, {
                            point: [event.clientX, event.clientY], pointerId: event.pointerId,
                            sinceScroll: since('scroll', now), sinceTouch: since('touchend', now),
                            wait: estimate, isPrevented: () => event.defaultPrevented
                        });
                    }
                }
            });
            const { controller, videoFit, columnFit, entryWait } = corrections;
            chatFit = corrections.chatFit;
            const sampleControls = connectControls({ page, lifecycle, adapter, diagnostics, isOwnOverlay, corrections });
            pageCompare = page.YouTubeNarrowViewPageCompare.createPageCompare({
                window: page, lifecycle, adapter, record: diagnostics.recordPage,
                describeCorrection: () => {
                    const { state, reason } = columnFit.getStatus();
                    return `${state}:${reason}`;
                }
            });
            diagnostics.setEntryWait(entryWait.getStatus);
            const readBranding = (when) => diagnostics.recordBranding(when, adapter.describeBranding());
            // The panel would cover what a finger can reach on the picture.
            readBeforePanel = () => {
                compareLive();
                sampleControls('BEFORE_PANEL');
                readBranding('BEFORE_PANEL');
            };
            readDetails = () => {
                diagnostics.recordDetailsView(adapter.describeParts());
                // Taken again only when the page has changed since.
                if (diagnostics.needsBranding()) readBranding('WHILE_OPEN');
            };
            page.document.addEventListener('load', ({ target }) => {
                if (adapter.isChatIframe(target)) diagnostics.recordChatLoad();
            }, { capture: true, passive: true });
            const { SETTLE_MS } = page.YouTubeNarrowViewSettledCorrection;
            diagnostics.setSampling(() => ({
                delayMs: SETTLE_MS, ...videoFit.getStatus(), column: columnFit.getStatus(), chat: chatFit.getStatus(),
                mutationReportFailures: controller.reportFailureCount()
            }));
        }
    };

    // The controls of the player are read when something has happened anyway: with a
    // measurement, when they have come or gone, before a click, and before the panel
    // covers them. It asks for no measurement, observes nothing more and has no timer.
    function connectControls({ page, lifecycle, adapter, diagnostics, isOwnOverlay, corrections }) {
        const reads = createControlReads({ window: page, adapter, selectors: page.YouTubeNarrowViewAdapter.SELECTORS, isOwnOverlay });
        const log = createControlLog();
        const now = () => Math.round(page.performance.now());
        const isInFullscreen = () => adapter.readFullscreenKind() !== 'NONE';
        let marks = { ON: 'NOT_READ', OFF: 'NOT_READ' };
        let layout = null;
        let target = null;
        note = (kind, detail) => log.note(now(), kind, detail);

        // A reading that fails is counted, and holds up nothing.
        function sample(cause) {
            const start = page.performance.now();
            try {
                const found = reads.read();
                log.record(now(), cause, mode(), found, page.performance.now() - start);
                if (cause === 'BEFORE_PANEL') marks = { ...marks, [mode()]: reads.readOwnMarks() };
            } catch {
                log.failed();
            }
        }
        const watch = (type, listener) => page.document.addEventListener(type, (event) => {
            try {
                listener(event);
            } catch {
                log.failed();
            }
        }, { capture: true, passive: true });

        lifecycle.subscribe({
            context({ targetKey }) {
                if (target !== null && targetKey !== target) note('page', 'OTHER_VIDEO_OR_PAGE');
                target = targetKey;
            },
            result({ snapshot: { fullscreen, clientViewport, elements } }) {
                // Outside of fullscreen only when another arrangement is likely.
                const next = JSON.stringify([fullscreen.state, clientViewport.width, elements.nativeChat.status, elements.playlist.status, mode()]);
                if (fullscreen.state !== 'NONE' || next !== layout) sample('MEASUREMENT');
                layout = next;
            }
        });
        watch('transitionend', ({ target: moved, propertyName }) => {
            if (MOVED_BY.includes(propertyName) && isInFullscreen() && MOVED_PARTS.includes(reads.nameOf(moved))) sample('CONTROLS_MOVED');
        });
        watch('click', ({ target: clicked }) => {
            if (!isInFullscreen() || isOwnOverlay(clicked)) return;
            sample('BEFORE_CLICK'); // the page has not heard of it yet
            note('click', reads.nameOf(clicked));
        });

        exportAll = (envelope) => {
            const describe = (name) => {
                const status = corrections[name]?.getStatus();
                return status ? `${status.state}:${status.reason}` : 'NOT_CONNECTED';
            };
            return exportControls(log, {
                ...envelope,
                corrections: {
                    mode: mode(), meaning: isOff ? 'CORRECTIONS_OFF_BUT_EXTENSION_RUNNING' : 'AS_THE_PRODUCT',
                    picture: describe('videoFit'), column: describe('columnFit'), chat: describe('chatFit'), marksLeft: marks
                },
                input: reads.readInput()
            }, (limit) => diagnostics.exportCompact('transition', {}, limit));
        };
        return sample;
    }
})(window);
