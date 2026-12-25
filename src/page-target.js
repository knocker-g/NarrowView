// Pure page / viewport applicability rules. No DOM access.
(function (global) {
    const PAGE = Object.freeze({ WATCH: 'WATCH', NOT_WATCH: 'NOT_WATCH', UNKNOWN: 'UNKNOWN' });
    const VIEWPORT = Object.freeze({ NARROW: 'NARROW', WIDE: 'WIDE', UNKNOWN: 'UNKNOWN' });
    const APPLICABILITY = Object.freeze({
        APPLICABLE: 'APPLICABLE',
        NOT_APPLICABLE: 'NOT_APPLICABLE',
        UNKNOWN: 'UNKNOWN'
    });

    // DOCUMENT: the whole page is fullscreen. ELEMENT: only a part of it.
    const FULLSCREEN = Object.freeze({ NONE: 'NONE', DOCUMENT: 'DOCUMENT', ELEMENT: 'ELEMENT', UNKNOWN: 'UNKNOWN' });
    const isFullscreen = (kind) => kind === FULLSCREEN.DOCUMENT || kind === FULLSCREEN.ELEMENT;

    // Intentionally undecided until real-device diagnosis. While null, the
    // viewport class is UNKNOWN and no page can become APPLICABLE.
    const NARROW_MAX_WIDTH_PX = null;

    function page(state, reason, videoId = null, listId = null) {
        return Object.freeze({
            state,
            reason,
            videoId,
            listId,
            targetKey: state === PAGE.WATCH ? `watch:${videoId}|list:${listId ?? ''}` : null
        });
    }

    function classifyPage(href) {
        let url;
        try {
            url = new URL(href);
        } catch {
            return page(PAGE.UNKNOWN, 'invalid-url'); // reported as a state, not hidden
        }
        if (url.protocol !== 'https:' || url.hostname !== 'www.youtube.com') {
            return page(PAGE.NOT_WATCH, 'other-origin');
        }
        // /live/<id> may render a watch layout, but that is unconfirmed.
        if (url.pathname.startsWith('/live/')) return page(PAGE.UNKNOWN, 'live-path-unconfirmed');
        if (url.pathname !== '/watch') return page(PAGE.NOT_WATCH, 'other-path');
        const videoId = url.searchParams.get('v');
        if (!videoId || !/^[\w-]+$/.test(videoId)) return page(PAGE.UNKNOWN, 'missing-video-id');
        return page(PAGE.WATCH, 'standard-watch', videoId, url.searchParams.get('list') || null);
    }

    // Widths are those of the document (documentElement.clientWidth): content that
    // overflows can enlarge innerWidth.
    // Separates "not decided yet" (expected) from "could not be read".
    function explainViewport(clientViewport, narrowMaxWidthPx = NARROW_MAX_WIDTH_PX) {
        if (!Number.isFinite(narrowMaxWidthPx) || narrowMaxWidthPx <= 0) return 'threshold-undecided';
        return clientViewport?.status === 'MEASURED' ? 'threshold-compared' : 'viewport-unreadable';
    }

    function classifyViewport(clientViewport, narrowMaxWidthPx = NARROW_MAX_WIDTH_PX) {
        if (explainViewport(clientViewport, narrowMaxWidthPx) !== 'threshold-compared') return VIEWPORT.UNKNOWN;
        return clientViewport.width <= narrowMaxWidthPx ? VIEWPORT.NARROW : VIEWPORT.WIDE;
    }

    // For features of the normal page. Fullscreen has its own layout and rules.
    function evaluateApplicability(pageInfo, viewportClass, fullscreen = FULLSCREEN.NONE) {
        if (pageInfo.state === PAGE.NOT_WATCH || viewportClass === VIEWPORT.WIDE ||
            isFullscreen(fullscreen)) return APPLICABILITY.NOT_APPLICABLE;
        return pageInfo.state === PAGE.WATCH && viewportClass === VIEWPORT.NARROW &&
            fullscreen === FULLSCREEN.NONE
            ? APPLICABILITY.APPLICABLE
            : APPLICABILITY.UNKNOWN;
    }

    // For fullscreen features. The width does not matter here, and only the kind
    // of fullscreen that was measured on a device is accepted.
    function evaluateFullscreenApplicability(pageInfo, fullscreen) {
        if (pageInfo.state === PAGE.NOT_WATCH) return APPLICABILITY.NOT_APPLICABLE;
        if (pageInfo.state !== PAGE.WATCH || fullscreen === FULLSCREEN.UNKNOWN) return APPLICABILITY.UNKNOWN;
        return fullscreen === FULLSCREEN.DOCUMENT ? APPLICABILITY.APPLICABLE : APPLICABILITY.NOT_APPLICABLE;
    }

    // For a normal-page feature that decides about the width itself, from the
    // layout it measures, instead of a threshold shared by all features.
    function evaluateWatchApplicability(pageInfo, fullscreen) {
        if (pageInfo.state === PAGE.NOT_WATCH || isFullscreen(fullscreen)) return APPLICABILITY.NOT_APPLICABLE;
        return pageInfo.state === PAGE.WATCH && fullscreen === FULLSCREEN.NONE
            ? APPLICABILITY.APPLICABLE : APPLICABILITY.UNKNOWN;
    }

    const api = {
        PAGE, VIEWPORT, APPLICABILITY, FULLSCREEN, NARROW_MAX_WIDTH_PX,
        classifyPage, explainViewport, classifyViewport, isFullscreen,
        evaluateApplicability, evaluateFullscreenApplicability, evaluateWatchApplicability
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPageTarget = api;
})(typeof window !== 'undefined' ? window : globalThis);
