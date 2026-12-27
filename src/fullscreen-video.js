// The fullscreen picture correction: what it writes and where it works. The
// rules are in fullscreen-video-policy.js, the procedure in settled-correction.js.
(function (global) {
    const { SETTLE_MS, MAX_FAILED_TRIALS, createSettledCorrection } = typeof require === 'function'
        ? require('./settled-correction.js') : global.YouTubeNarrowViewSettledCorrection;
    const MARKER = Object.freeze({
        target: 'video', kind: 'attribute', name: 'data-ynv-fullscreen-fit', value: 'active'
    });
    // place: 'active' beside a panel, 'below' where the panel is below the player.

    // The marker comes last, so the rule never matches without its values.
    const toOperations = ({ place = MARKER.value, ...offsets }) => [
        ...Object.entries(offsets).map(([name, value]) => ({
            target: 'video', kind: 'property', name: `--ynv-fit-${name}`, value: `${value}px`
        })),
        { ...MARKER, value: place }
    ];

    // probe('fullscreen-video', { state, reason }) and beforeSettle() are for diagnosis.
    function createFullscreenVideo({ policy, probe = null, ...connections }) {
        return createSettledCorrection({
            ...connections,
            feature: policy.FEATURE,
            policy: {
                ...policy,
                toOperations,
                findFailure: (snapshot) => (policy.isEffective(snapshot) ? null : 'not-effective')
            },
            findOutOfScope: ({ fullscreen }) => (fullscreen === 'DOCUMENT' ? null : `fullscreen-${fullscreen}`),
            probe: probe && ((detail) => probe('fullscreen-video', detail))
        });
    }

    const api = { SETTLE_MS, MAX_FAILED_TRIALS, MARKER, createFullscreenVideo };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenVideo = api;
})(typeof window !== 'undefined' ? window : globalThis);
