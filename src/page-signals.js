// Changes of the page that no event of the window tells: more reasons for the
// lifecycle to measure again. They observe only; nothing is operated.
(function (global) {
    // needsScroll(): whether a scroll of the page matters right now.
    function createSignals({ document, adapter, needsScroll }) {
        const onGeometryNode = ({ target }) => adapter.affectsGeometry(target);
        return [
            { target: document, type: 'transitionend', name: 'layout-transition', accepts: onGeometryNode },
            // The page's own drag of the player is over, or has been left where it was.
            ...['touchend', 'touchcancel'].map((type) => ({
                target: document, type, name: 'drag-end', accepts: ({ touches }) => !touches?.length && adapter.isDragNews()
            })),
            { target: document, type: 'loadedmetadata', name: 'video-metadata', accepts: onGeometryNode },
            { target: document, type: 'resize', name: 'video-resize', accepts: onGeometryNode },
            // Only the page itself, not a box in it.
            {
                target: document, type: 'scroll', name: 'document-scroll',
                accepts: ({ target }) => target === document && needsScroll()
            }
        ];
    }

    const api = { createSignals };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPageSignals = api;
})(typeof window !== 'undefined' ? window : globalThis);
