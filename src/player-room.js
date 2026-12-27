// Where the controls of the player can be: from the margin that the page keeps at the left
// of its bar to the same margin at the right end of the player, as far as it can be seen.
//
// Only the left end and the lower edge of the bar are used, never its width. The page sizes
// the bar when it is told of another size, which can be one step late: as wide as the screen
// with the chat open, and as wide as beside the chat when that has been closed.
(function (global) {
    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;

    // height: from the upper edge of the player to the lower edge of the bar, which is
    // higher while the page shows a bit of its recommendations.
    function findRoom(player, bar) {
        const end = right(player) - (bar.left - player.left);
        return { left: bar.left, right: end, bottom: bottom(bar), width: end - bar.left, height: bottom(bar) - player.top };
    }

    const api = { findRoom };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPlayerRoom = api;
})(typeof window !== 'undefined' ? window : globalThis);
