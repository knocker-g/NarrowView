// Normalized, immutable layout snapshot and its staleness rule. No DOM access.
(function (global) {
    const BINDING = Object.freeze({ MATCH: 'MATCH', MISMATCH: 'MISMATCH', UNKNOWN: 'UNKNOWN' });

    function deepFreeze(value) {
        if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            Object.freeze(value);
            Object.values(value).forEach(deepFreeze);
        }
        return value;
    }

    // After an SPA navigation the URL can change before the DOM does.
    function bindTarget(page, domVideoId) {
        if (domVideoId.status !== 'MEASURED') return BINDING.UNKNOWN;
        return domVideoId.value === page.videoId ? BINDING.MATCH : BINDING.MISMATCH;
    }

    function createSnapshot({ page, generation, revision, readings }) {
        const { identity, domVideoId, ...layout } = structuredClone(readings);
        return deepFreeze({
            identity: { targetKey: page.targetKey, generation, revision, ...identity },
            target: { videoId: page.videoId, listId: page.listId },
            targetBinding: bindTarget(page, domVideoId),
            ...layout
        });
    }

    // Returns the first identity field that no longer matches, or null when current.
    function findStaleField(snapshot, currentIdentity) {
        if (!snapshot || !currentIdentity) return 'unavailable';
        return ['generation', 'targetKey', 'revision', 'rootKey', 'frameKey', 'domVideoKey']
            .find((field) => snapshot.identity[field] !== currentIdentity[field]) ?? null;
    }

    const api = { BINDING, createSnapshot, findStaleField };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewLayoutSnapshot = api;
})(typeof window !== 'undefined' ? window : globalThis);
