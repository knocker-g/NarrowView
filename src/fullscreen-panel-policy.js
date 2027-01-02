// Pure rules for any other panel beside the fullscreen player: the description, what belongs
// to the video, the transcript, comments. The page gives all of them the same box and the
// width it has on a desktop. They get the width and the edges that chat and playlist get
// there (side-panel.js), and nothing is asked about what is in them.
(function (global) {
    const isNode = typeof require === 'function';
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;
    const { describePanel, classifyPlaylistState, classifyInfoState } = isNode ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;

    const api = describePanel({
        feature: 'fullscreenPanel', name: 'info', target: 'infoPanel', classify: classifyInfoState,
        // The box itself is all that is known. What fills it is up to the style sheet.
        readBoxes: ({ elements }) => ({ panel: elements.infoPanel?.rect ?? null, content: elements.infoPanel?.rect ?? null }),
        findOther: (snapshot) => (classifyChatState(snapshot) === 'OPEN' ? 'CHAT' : classifyPlaylistState(snapshot) === 'OPEN' ? 'PLAYLIST' : null),
        quietBlocks: ['info:OFFSCREEN', 'panel-not-at-edge'],
        property: '--ynv-fs-panel-width', marker: 'data-ynv-fullscreen-panel'
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenPanelPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
