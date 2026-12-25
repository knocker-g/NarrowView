// Trial build only: the corrections of the product (src/corrections.js) with a report
// of what they do, for the runtime that diagnostic/boot.js creates.
(function (window) {
    const { ADAPTER_OPTIONS, POLICIES, connectCorrections } = window.YouTubeNarrowViewCorrections;
    const column = window.YouTubeNarrowViewWatchColumnPolicy;
    const chat = window.YouTubeNarrowViewChatFitPolicy;
    let chatFit = null;
    let readDetails = null;
    let readBeforePanel = null;
    let pageCompare = null;
    window.YouTubeNarrowViewTrial = {
        adapterOptions: ADAPTER_OPTIONS,
        policies: POLICIES,
        // The chat follows the keyboard, also when the page is scrolled meanwhile.
        needsScroll: () => Boolean(chatFit?.isFollowing()),
        readPages: () => pageCompare?.readNow(),
        readDetails: () => readDetails?.(),
        readBeforePanel: () => readBeforePanel?.(),
        connect({ window: page, lifecycle, adapter, diagnostics }) {
            // What came before a touch may matter for what becomes of it.
            const latest = { scroll: null, touchend: null };
            for (const type of Object.keys(latest)) {
                page.document.addEventListener(type, () => { latest[type] = page.performance.now(); }, { capture: true, passive: true });
            }
            const since = (type, now) => (latest[type] === null ? null : now - latest[type]);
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
            readBeforePanel = () => readBranding('BEFORE_PANEL');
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
})(window);
