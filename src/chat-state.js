// Pure: what state the native chat is in, seen from its outer boxes only. The
// chat document is never inspected. Needs a snapshot with stage readings.
(function (global) {
    const { intersect } = typeof require === 'function'
        ? require('./video-content.js') : global.YouTubeNarrowViewVideoContent;

    function classifyChatState({ elements, fullscreen, stage, clientViewport }) {
        const chat = elements.nativeChat;
        if (chat.status === 'MISSING') return 'ABSENT';
        if (chat.status === 'NOT_RENDERED') return 'NOT_DISPLAYED';
        if (chat.status !== 'MEASURED' || !stage) return 'UNKNOWN';
        const { chatIframe, chatVisible } = stage;
        const isFullscreen = fullscreen.status === 'MEASURED' && fullscreen.state !== 'NONE';
        if (isFullscreen && !fullscreen.containsChat) return 'OUTSIDE_FULLSCREEN';
        if (chatVisible.value === false) return 'HIDDEN';
        if (['MISSING', 'NOT_RENDERED'].includes(chatIframe.status)) return 'COLLAPSED';
        if (chatIframe.status !== 'MEASURED') return 'UNKNOWN';
        if (chatIframe.rect.width === 0 || chatIframe.rect.height === 0) return 'COLLAPSED';
        // Below the fold is normal while scrolling a page, but not in fullscreen.
        if (isFullscreen && clientViewport.status === 'MEASURED' && !intersect(chatIframe.rect,
            { top: 0, left: 0, width: clientViewport.width, height: clientViewport.height })) return 'OFFSCREEN';
        return 'OPEN';
    }

    const api = { classifyChatState };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewChatState = api;
})(typeof window !== 'undefined' ? window : globalThis);
