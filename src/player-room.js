// How the screen is held, and where the controls of the player can be: from the margin that the
// page keeps at the left of its bar to the same margin at the right end of the player, as far
// as it can be seen.
//
// Only the left end and the lower edge of the bar are used, never its width. The page sizes
// the bar when it is told of another size, which can be one step late: as wide as the screen
// with the chat open, and as wide as beside the chat when that has been closed.
(function (global) {
    // Held upright, also while a keyboard makes the page wider than high. What a browser tells
    // about its screen is believed for a phone only while the page is as narrow as one is then:
    // on its side it is wider, whatever is told (the same in the style sheets).
    const NARROW_PX = 540;
    const isUpright = ({ clientViewport: view, theatre }) => view.width <= view.height ||
        (theatre?.isScreenPortrait === true && (view.width <= NARROW_PX || theatre.screenWidth > NARROW_PX));

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;

    // height: from the upper edge of the player to the lower edge of the bar, which is
    // higher while the page shows a bit of its recommendations.
    function findRoom(player, bar) {
        const end = right(player) - (bar.left - player.left);
        return { left: bar.left, right: end, bottom: bottom(bar), width: end - bar.left, height: bottom(bar) - player.top };
    }

    // --- in a room with little width ---

    // What the time needs from 10 hours on, "11:23:45 / 12:34:56", and a gap.
    const LONG_TIME_PX = 160;
    // The column of the button for the volume, under which its slider opens, is the third from
    // the right. Up to this width of the room it would be over the button for the next video.
    const VOLUME_AT_RIGHT_PX = 464;
    // Then the title is between it and the others, if that leaves 120 for it. If not it goes
    // below them, where the player is high enough for it above the button to play.
    const TITLE_BESIDE_PX = 372;
    const TITLE_BELOW_HEIGHT_PX = 326;
    const ROW_OFF_PX = 8; // farther away it is not that row, but on its way

    // How far the outer buttons reach over the margin (the same in control-places.css).
    const findEdge = (width) => Math.min(Math.max((392 - width) / 4, 0), 8);
    // What has another place than usual in fullscreen (control-places.css).
    const findNarrow = ({ width, height }) => [
        width < VOLUME_AT_RIGHT_PX && 'volume', width < TITLE_BESIDE_PX && height >= TITLE_BELOW_HEIGHT_PX && 'title', width / 2 - 24 < LONG_TIME_PX && 'time'
    ].filter(Boolean).join(' ');

    // Where the button for the recommendations goes in an arrangement for a finger: in the row
    // of the time, 110 above the lower edge of the bar (low: 49). In the middle of it, if that
    // leaves enough for a long time. If not, above the button for fullscreen; and in a low
    // player, which has no room there, before the column of the volume.
    // row: the box of the buttons at the right end, by which it is as high as they are. The page
    // has them a few pixels lower or higher in players of different sizes.
    function findGridPlace(room, places, size = 48, row = null) {
        const usual = room.bottom - (places === 'low' ? 49 : 110);
        const low = row?.height > 0 && Math.abs(bottom(row) - usual) <= ROW_OFF_PX ? bottom(row) : usual;
        if (places === 'low') return { left: room.right + findEdge(room.width) - 4 * 48, bottom: low };
        return findNarrow(room).includes('time') ? { left: room.right - size, bottom: low - 56 } : { left: null, bottom: low };
    }

    const api = { isUpright, findRoom, findNarrow, findGridPlace };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPlayerRoom = api;
})(typeof window !== 'undefined' ? window : globalThis);
