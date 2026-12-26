// Content script entry point of the product: wires the modules together once per page.
(function (window) {
    if (window.YouTubeNarrowViewRuntime) return;
    // Without one of these no page can be told, measured, decided on or restored, or a
    // change would be missed. Every other part belongs to single features (corrections.js).
    const REQUIRED = ['PageTarget', 'Adapter', 'LayoutSnapshot', 'FeatureCapability', 'Lifecycle', 'PageSignals',
        'MutationLedger', 'MutationController', 'Corrections'];
    const missing = REQUIRED.filter((name) => !window[`YouTubeNarrowView${name}`]);
    if (missing.length) {
        // The page stays as it is.
        window.console?.error(`YouTubeNarrowView: NOT_STARTED:missing:${missing.join(',')}`);
        return;
    }
    const { ADAPTER_OPTIONS, POLICIES, connectCorrections } = window.YouTubeNarrowViewCorrections;
    const { document } = window;
    const adapter = window.YouTubeNarrowViewAdapter.createAdapter({ window, document, ...ADAPTER_OPTIONS });
    let corrections = null;
    const lifecycle = window.YouTubeNarrowViewLifecycle.createLifecycle({
        window,
        adapter,
        pageTarget: window.YouTubeNarrowViewPageTarget,
        layoutSnapshot: window.YouTubeNarrowViewLayoutSnapshot,
        featureCapability: window.YouTubeNarrowViewFeatureCapability,
        policies: POLICIES,
        signals: window.YouTubeNarrowViewPageSignals.createSignals({
            // The chat follows the keyboard, also when the page is scrolled meanwhile.
            document, adapter, needsScroll: () => Boolean(corrections?.chatFit?.isFollowing())
        })
    });
    corrections = connectCorrections({ window, lifecycle, adapter });
    // Last: an error before this leaves the page as it is, and is told in the console.
    window.YouTubeNarrowViewRuntime = lifecycle;
    lifecycle.start();
})(window);
