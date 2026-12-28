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

    // The page can be moved out of its place as a whole, and back, with every box in it as large
    // as before: no event and no size tells that. While the picture has to stay as the page has it
    // for that reason alone, the browser tells when more or less of the player is on the screen.
    // Where the player is stays judged by the rules. Nothing is watched otherwise.
    const OUT_OF_PLACE = 'candidate-not-visible';
    const SHARES = Object.freeze([0, 0.25, 0.5, 0.75, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99, 0.995, 0.998, 1]);
    function watchForReturn({ window, lifecycle, adapter }, feature) {
        let watched = null; // { nodeId, observer }
        const stop = () => {
            watched?.observer.disconnect();
            watched = null;
        };
        lifecycle.subscribe({
            result({ snapshot, eligibility }) {
                const { nodeId } = snapshot.elements.player;
                if (snapshot.fullscreen.state === 'NONE' || eligibility[feature].reason !== OUT_OF_PLACE) return stop();
                if (watched?.nodeId === nodeId) return undefined;
                stop();
                const player = adapter.resolve('player');
                if (!window.IntersectionObserver || player?.nodeId !== nodeId) return undefined;
                let isFirst = true; // it always begins with how it is now
                const observer = new window.IntersectionObserver(lifecycle.guard((entries) => {
                    const isNews = !isFirst || entries.at(-1).intersectionRatio >= SHARES.at(-2);
                    isFirst = false;
                    if (isNews) lifecycle.requestMeasure('player-position');
                }), { threshold: [...SHARES] });
                observer.observe(player.element);
                watched = { nodeId, observer };
                return undefined;
            },
            context({ fullscreen }) { if (fullscreen !== 'DOCUMENT') stop(); },
            release: stop
        });
    }

    // probe('fullscreen-video', { state, reason }) and beforeSettle() are for diagnosis.
    function createFullscreenVideo({ policy, probe = null, window = null, ...rest }) {
        const connections = { ...rest, window };
        if (window) watchForReturn(connections, policy.FEATURE);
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
