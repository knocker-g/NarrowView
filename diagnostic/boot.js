// Diagnostic build only: replaces src/content.js and connects the shared
// runtime to the collector. Uses the same guard, so the runtime starts once.
// A trial build adds window.YouTubeNarrowViewTrial, which connects the corrections.
(function (window) {
    if (window.YouTubeNarrowViewRuntime) return;
    const panel = window.YouTubeNarrowViewDiagnosticPanel; // absent if the UI failed
    const trial = window.YouTubeNarrowViewTrial ?? null;
    let stage = 'create';
    try {
        const diagnostics = window.YouTubeNarrowViewDiagnostics.createDiagnostics({
            now: () => window.performance.now(), enabled: true, limit: 20, keyLimit: 50
        });
        const { document } = window;
        const isOwnOverlay = ({ id }) => id === 'ynv-diagnostic-host';
        const adapter = window.YouTubeNarrowViewAdapter.createAdapter({
            window, document, diagnose: window.YouTubeNarrowViewAdapterDiagnostics.createDiagnosticReads,
            trace: true, isOwnOverlay,
            ...trial?.adapterOptions
        });
        // Scrolling matters only while the input diagnosis records or a correction
        // follows the keyboard.
        const signals = window.YouTubeNarrowViewPageSignals.createSignals({
            document, adapter, needsScroll: () => diagnostics.isInputRecording() || Boolean(trial?.needsScroll?.())
        });
        const lifecycle = window.YouTubeNarrowViewLifecycle.createLifecycle({
            window,
            adapter,
            pageTarget: window.YouTubeNarrowViewPageTarget,
            layoutSnapshot: window.YouTubeNarrowViewLayoutSnapshot,
            featureCapability: window.YouTubeNarrowViewFeatureCapability,
            probe: trial?.timeProbe?.(diagnostics.probe) ?? diagnostics.probe,
            signals,
            policies: trial?.policies
        });
        window.YouTubeNarrowViewRuntime = lifecycle;
        diagnostics.attach(lifecycle);
        lifecycle.subscribe({
            result() { if (diagnostics.needsBoxes()) diagnostics.recordBoxes(adapter.readBoxes()); }
        });
        // Either one takes the single later measurement, so there is only one timer.
        if (trial) trial.connect({ window, lifecycle, adapter, diagnostics, isOwnOverlay });
        else window.YouTubeNarrowViewDelayedSample.createDelayedSampler({ window, lifecycle, adapter, diagnostics });
        // Returns false when there is nothing to measure on this page.
        const measure = () => {
            diagnostics.markNext('MANUAL');
            const isComing = lifecycle.requestMeasure('manual-refresh');
            if (!isComing) diagnostics.markNext('EVENT');
            return isComing;
        };
        panel?.connect(diagnostics, {
            measure,
            ...(trial?.toggleCorrections && {
                exportEvidence: trial.exportEvidence,
                noteCost: trial.noteCost,
                toggleCorrections() {
                    const isOff = trial.toggleCorrections();
                    measure();
                    return isOff;
                }
            }),
            readDetails: () => trial?.readDetails?.(),
            readBeforePanel: () => trial?.readBeforePanel?.(),
            readWidth() {
                trial?.readPages?.();
                diagnostics.recordWidthPath(adapter.readWidthPath());
            }
        });
        if (panel) lifecycle.subscribe({ result: panel.refresh });
        stage = 'start';
        lifecycle.start();
        panel?.setBoot('STARTED');
    } catch (error) {
        // Code only: the raw message may contain page data.
        panel?.setBoot(`INIT_FAILED:${stage}:${error instanceof TypeError ? 'TypeError' : 'OtherError'}`);
        if (!panel) throw error;
    }
})(window);
