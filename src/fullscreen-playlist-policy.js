// Pure rules for the playlist beside the fullscreen player. The page gives it the width it
// has on a desktop and a gap above it: on a phone in landscape that is almost half of the
// screen. It gets the width and the edges that the chat gets in the same place.
//
// It goes by the screen and the page's own width of the panel only. While the chat is open
// in the same box its width is that of the chat, and this one stands back. What it has in
// common with any other panel there is in side-panel.js.
(function (global) {
    const isNode = typeof require === 'function';
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;
    const { describePanel, classifyPlaylistState } = isNode ? require('./side-panel.js') : global.YouTubeNarrowViewSidePanel;

    const api = describePanel({
        feature: 'fullscreenPlaylist', name: 'playlist', target: 'playlistPanel', classify: classifyPlaylistState,
        readBoxes: ({ elements }) => ({ panel: elements.playlistPanel?.rect ?? null, content: elements.playlist?.rect ?? null }),
        findOther: (snapshot) => (classifyChatState(snapshot) === 'OPEN' ? 'CHAT' : null),
        quietBlocks: ['playlist:OFFSCREEN', 'panel-not-at-edge', 'playlist-not-in-panel'],
        property: '--ynv-fs-playlist-width', marker: 'data-ynv-fullscreen-playlist'
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFullscreenPlaylistPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
