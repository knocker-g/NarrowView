// Pure rules for the order of a single column on a screen held upright: the video, the chat,
// the playlist, the details. The page has the playlist before the chat, which moves by all of
// its height each time the playlist is opened or closed.
//
// The mark says nothing about a video and has no value. page-order.css asks again for each
// condition of the layout, so that a turn of the screen takes effect at once. Where the chat
// ends follows from where it begins, and is up to chat-fit-policy.js.
(function (global) {
    const TOLERANCE_PX = 2;
    const MARGINS_PX = 48; // what the page keeps free beside the two, at most

    const right = ({ left, width }) => left + width;

    // Whether the rules of the style sheet match now.
    const isUpright = ({ clientViewport: view, theatre }) => view.width < view.height || theatre.isScreenPortrait === true;

    function findBlock(snapshot) {
        const { fullscreen, pageOrder, theatre } = snapshot;
        if (!pageOrder.isTouch) return 'no-touch-input';
        if (fullscreen.state !== 'NONE') return 'fullscreen';
        if (!theatre.isSingle) return 'more-than-one-column';
        // The chat is elsewhere then, and theatre-chat.css puts it below the player.
        if (theatre.isTheatre && theatre.isFixed) return 'theatre-mode';
        if (!isUpright(snapshot)) return 'not-upright';
        if (!pageOrder.isTogether) return 'chat-and-playlist-not-together';
        // Without a playlist that is shown the chat follows the video already.
        return pageOrder.playlist ? null : 'no-playlist';
    }

    function findFailure({ pageOrder: { box, chat, playlist } }) {
        if (!chat || !(chat.height > 0)) return null;
        if (chat.width < box.width - MARGINS_PX || chat.left < box.left - TOLERANCE_PX || right(chat) > right(box) + TOLERANCE_PX) return 'width-lost';
        return playlist && playlist.height > 0 && chat.top > playlist.top ? 'not-effective' : null;
    }

    const api = Object.freeze({
        FEATURE: 'pageOrder', isStanding: true,
        findBlock,
        // Who is writing must not see the line move.
        findStartBlock: ({ pageOrder }) => (pageOrder.hasFocus ? 'chat-has-focus' : null),
        isForeign: () => true, isOrdinaryPause: () => true,
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-page-order', value: 'active' }],
        findFailure,
        describeCondition: ({ clientViewport: view }) => JSON.stringify([view.width, view.height].map(Math.round)),
        describeSituation({ identity, clientViewport, fullscreen, theatre, pageOrder }) {
            const box = (rect) => rect && [rect.left, rect.top, rect.width].map(Math.round);
            return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state, theatre?.isSingle ?? null,
                theatre?.isTheatre ?? null, theatre?.isFixed ?? null, pageOrder?.isTogether ?? null, pageOrder?.hasFocus ?? null, box(pageOrder?.chat), box(pageOrder?.playlist)]);
        }
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewPageOrderPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
