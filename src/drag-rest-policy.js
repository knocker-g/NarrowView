// Pure rules for what the page's own drag of the player leaves behind. The page lets a finger
// draw the whole watch page down: it moves the page with the finger, and puts it back when the
// drag ends. As soon as the browser takes the finger over, for scrolling or for a swipe of its
// own, that end never comes. The page then stays moved down by what the finger had gone until
// then, in fullscreen, after it and in the next fullscreen, with the player, the chat and all.
//
// The page tells the state itself, by a class that is there from the first move to the end. The
// mark says that nothing of the page is to be moved while that class is there, and drag-rest.css
// does the rest. No amount is computed, nothing is scrolled, no touch is stopped, and what the
// page has written stays as it is: it tidies up by itself at the end of its next drag.
//
// In fullscreen the mark is always there, so nothing moves in the first place. What a drag does
// there is up to the page as before. On the normal page a drag that is going on is the page's,
// and only what is left of one is taken back.
(function (global) {
    function findBlock({ fullscreen, drag }) {
        if (!drag.isTouch) return 'no-touch-input';
        if (fullscreen.state === 'DOCUMENT') return null;
        return drag.isLeft ? null : 'nothing-left';
    }

    const api = Object.freeze({
        FEATURE: 'dragRest',
        isStanding: true, // it says nothing about a video, and nothing of it is measured
        findBlock,
        // The page has let go of it and is still moving it to where it belongs.
        findStartBlock: ({ drag }) => (drag.isMoving ? 'still-moving' : null),
        findFailure: ({ drag }) => (drag.isShifted ? 'not-effective' : null),
        isForeign: () => true, isOrdinaryPause: () => true, // it changes nothing that it asks for
        plan: () => ({}),
        toOperations: () => [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-drag-rest', value: 'active' }],
        describeCondition: ({ fullscreen }) => fullscreen.state,
        describeSituation: ({ identity, fullscreen, drag }) => JSON.stringify([identity.rootKey, fullscreen.state, drag.isLeft, drag.isShifted, drag.isMoving])
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewDragRestPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
