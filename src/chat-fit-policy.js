// Pure rules for showing the video and the whole native chat, down to its input,
// at once in portrait. Two things are changed: empty space above the chat is
// taken away, and the chat gets the height that is left. What counts as empty is
// measured by the adapter; anything that could be content is left where it is.
// While most of the screen is covered, as by a keyboard, the bottom of the chat
// follows the bottom of what is visible instead. If the frame of the chat has the
// focus too, the keyboard is for its input: only then the player is shown smaller
// when there is no room for both, and the page is held in view. The browser scrolls the page for the input by
// itself then. That is not undone: the watch page is moved down by the same
// amount, so what was visible stays visible while typing. When the keyboard
// closes, what only the browser has scrolled is given back once (restore);
// anything that is not certain to be the browser's stays, and the page is shown
// where it is scrolled to.
(function (global) {
    const isNode = typeof require === 'function';
    const { calculateNativeChatLayout, MIN_NATIVE_CHAT_HEIGHT_PX: MIN_HEIGHT, VIEWPORT_BOTTOM_GAP_PX: BOTTOM_GAP } = isNode
        ? require('./native-chat-layout-core.js') : global.YouTubeNarrowViewNativeChatLayoutCore;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const FEATURE = 'chatFit';
    const TOLERANCE_PX = 1.5;
    // Browser controls that slide in and out take less than this away. It only
    // selects which rule computes the height; it never starts the correction.
    const COVERED_SHARE = 0.25;
    // A picture smaller than this is of no use: then the player stays as it is.
    const MIN_SCALE = 0.4;
    const SAME_SCALE = 0.01; // smaller differences do not rewrite it
    const ROUNDING_PX = 2; // what closing two gaps to whole pixels can leave
    // Scrolling that starts later after the keyboard has opened is the user's.
    const AUTO_SCROLL_START_MS = 1000;

    // Hides the noise of adding a scroll offset to a position.
    const round = (value) => Math.round(value * 100) / 100;
    const bottom = ({ top, height }) => top + height;
    const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
    // How far the watch page is scrolled as it is seen: without the part of the
    // scrolling that is made up for by moving the page down.
    const getFlow = ({ scroll, chatStack }) => scroll.y - (chatStack.shift ?? 0);
    const isPortrait = ({ clientViewport: view, chatStack }) =>
        view.width < view.height || chatStack.isScreenPortrait === true;
    // Zoomed in with two fingers: the visible part says nothing about the page.
    const isZoomed = ({ visualViewport, clientViewport }) => visualViewport.width < clientViewport.width * 0.98;

    // A page that is wider than the screen is shown smaller, so more of its height
    // is visible. The width is corrected separately; what is visible then counts.
    const getVisibleHeight = ({ visualViewport: view, clientViewport }) =>
        round(view.height * Math.min(1, clientViewport.width / view.width));
    // A bar of the page that is fixed at the bottom would lie over the input.
    const getUsableHeight = (snapshot) => getVisibleHeight(snapshot) - snapshot.chatStack.bottomInset;

    // The height that is visible when nothing covers the page: the tallest one
    // seen so far, or that of the page when it has been covered all the time.
    function getFullHeight(snapshot) {
        const { clientViewport, chatStack } = snapshot;
        const seen = Math.max(getVisibleHeight(snapshot), chatStack.tallest ?? 0);
        return seen < clientViewport.height * (1 - COVERED_SHARE) ? clientViewport.height : seen;
    }
    const isCovered = (snapshot) => !isZoomed(snapshot) && getVisibleHeight(snapshot) <
        Math.max(getFullHeight(snapshot), snapshot.clientViewport.height) * (1 - COVERED_SHARE);

    // The node of the chat frame that is being typed into, or null. A keyboard for
    // anything else, as the search box, is no reason to change the player.
    const getTypist = (snapshot) => (isCovered(snapshot) ? snapshot.chatStack.focusedFrame ?? null : null);

    // Where the chat would start, with the page at its top and the empty space
    // closed, if the player had the given scale. The same whatever is applied now.
    function getChatTop({ elements, chatStack, ...snapshot }, scale) {
        const { playerBlock: block, isClear, stack, block: inner } = chatStack;
        const { top } = elements.nativeChat.rect;
        const flow = getFlow({ chatStack, ...snapshot });
        if (!isClear || !block?.isAlone) return top + flow;
        const between = top - block.top - block.reach * block.scale -
            Math.max(stack.gap ?? 0, 0) - Math.max(inner.gap ?? 0, 0);
        return block.top + flow + block.reach * scale + between;
    }

    // Too little room, although not enough is covered to be a keyboard: for a
    // moment while one closes. Does not depend on the scale that is applied.
    function isTight(snapshot) {
        const chatTop = getChatTop(snapshot, 1);
        const fits = (height) => height - chatTop - BOTTOM_GAP >= MIN_HEIGHT;
        return !isZoomed(snapshot) && !fits(getUsableHeight(snapshot)) && fits(getFullHeight(snapshot));
    }
    const isShort = (snapshot) => isCovered(snapshot) || isTight(snapshot);

    // The scale at which the whole player, what is below it and a chat of the
    // minimum height are visible together. 1 when it is not needed, not possible,
    // or has turned out not to work. Only with a way to keep it in view: a smaller
    // player that the browser has scrolled away helps nobody.
    function planScale(snapshot, applied, canHold) {
        const { chatStack } = snapshot;
        const { playerBlock: block } = chatStack;
        if (!isCovered(snapshot)) return { scale: 1, isScaleRejected: false };
        if (getTypist(snapshot) === null) return { scale: 1, isScaleRejected: Boolean(applied?.isScaleRejected) };
        const isRejected = Boolean(applied?.isScaleRejected) ||
            (applied?.scale < 1 && (!block?.isAlone || Math.abs(block.scale - applied.scale) > 2 * SAME_SCALE));
        if (isRejected || !canHold || !chatStack.isClear || !block?.isAlone || !(block.reach > 0)) {
            return { scale: 1, isScaleRejected: isRejected };
        }
        const missing = getChatTop(snapshot, 1) + MIN_HEIGHT + BOTTOM_GAP + ROUNDING_PX - getUsableHeight(snapshot);
        const wanted = Math.floor((1 - missing / block.reach) * 1000) / 1000;
        const scale = wanted >= 1 || wanted < MIN_SCALE ? 1 : wanted;
        const isSame = applied?.scale < 1 && scale < 1 && Math.abs(applied.scale - scale) < SAME_SCALE;
        return { scale: isSame ? applied.scale : scale, isScaleRejected: false };
    }

    // Keeps the watch page where it is seen while the browser scrolls for the
    // input. hold.size is how far the page is moved down once hold.from has been
    // scrolled; the style sheet does that together with the scrolling.
    // opening: typing has just begun, and all scrolling is the browser's.
    // Afterwards the size is fixed. It only shrinks, when the user scrolls up into
    // it, and is gone when the keyboard closes.
    // seen: the scroll position before the input, that is, what is being shown.
    // isClean: all scrolling since then is known to be the browser's, for the
    // input of this frame. Once in doubt, it stays so until the keyboard closes.
    // peak: the furthest it has been scrolled to since then. The browser does not
    // turn back on its way to the input.
    const getShift = ({ from, size }, scrollY) => clamp(scrollY - from, 0, size);
    // owed: scrolling of the browser that could not be made up for, because the
    // input would not have fitted. It is when the keyboard closes, unless the user
    // has scrolled since.
    const fix = (hold, scrollY) => {
        const size = round(getShift(hold, scrollY));
        const { seen, frame, isClean, peak } = hold;
        return { isOpening: false, from: 0, size, owed: round(Math.max(0, scrollY - seen - size)), last: scrollY, seen, frame, isClean, peak };
    };

    const isSamePlace = (a, b) => a !== null && Math.abs(a - b) <= 1;

    // Where the page was when the keyboard opened, and where it came to rest last
    // (null: not known). isDoubtful: some scrolling while typing was not certain to
    // be the browser's. null without a keyboard.
    function planCovering(snapshot, applied, { restScroll = null, isSettled = false }) {
        const { y } = snapshot.scroll;
        if (!isCovered(snapshot)) return null;
        const covering = applied?.covering ??
            { start: Math.min(restScroll ?? y, y), isKnown: restScroll !== null, rest: null, isDoubtful: false };
        return isSettled ? { ...covering, rest: y } : covering;
    }

    // Typing begins. With the keyboard, the page was where it was before that. If
    // the focus becomes known later, scrolling until then belongs to nobody.
    function beginHold(snapshot, { covering: before, hold }, covering, { now = 0, origin = null }) {
        const { scroll: { y }, identity: { frameKey: frame }, elements } = snapshot;
        const isFromStart = !before || isSamePlace(covering.start, y);
        const start = isFromStart ? covering.start : y;
        const isStartKnown = isFromStart ? covering.isKnown : covering.rest === y;
        const shift = hold ? getShift(hold, start) : 0;
        // What rounding has left of the last return is not added up.
        const seen = !hold && origin?.y === start ? origin.seen : start - shift;
        return {
            isOpening: true, seen, start, since: now, last: start, frame,
            peak: hold?.peak ?? start,
            isClean: isStartKnown && !covering.isDoubtful && (!hold || (hold.isClean && hold.frame === frame && isSamePlace(hold.last, y))),
            // Further than this the input itself would be scrolled out of sight.
            limit: bottom(elements.nativeChat.rect) + y - start
        };
    }

    function planHold(snapshot, applied, scale, covering, circumstances) {
        const { isManual = false, isSettled = false, now = 0 } = circumstances;
        const { scroll: { y } } = snapshot;
        const typist = getTypist(snapshot);
        if (!applied || !canHold(snapshot, circumstances)) return null;
        let { hold } = applied;
        const isNew = typist !== null && applied.typist !== typist;
        if (isNew) hold = beginHold(snapshot, applied, covering, circumstances);
        if (!hold) return null;
        const peak = Math.max(hold.peak, y);
        hold = { ...hold, peak, isClean: hold.isClean && round(peak - y) <= 1 };
        if (hold.isOpening) {
            // The input comes first: what does not fit is left to the scrolling.
            const need = getChatTop(snapshot, scale) + MIN_HEIGHT + BOTTOM_GAP - getUsableHeight(snapshot);
            hold = { ...hold, from: round(Math.max(hold.seen, need)), size: Math.ceil(getFullHeight(snapshot)) * 2 };
            const isMoving = Math.abs(y - hold.start) > 1;
            const isLate = isMoving && Math.abs(hold.last - hold.start) <= 1 && now - hold.since > AUTO_SCROLL_START_MS;
            if (y - hold.start > hold.limit) hold.isClean = false;
            if (!isNew && (isManual || isLate)) hold = { ...fix(hold, hold.last), isClean: false };
            else if (typist === null || (isSettled && isMoving)) hold = fix(hold, y);
            else hold.last = y;
        }
        if (!hold.isOpening) {
            const isStill = isSamePlace(hold.last, y);
            hold = {
                ...hold, size: Math.min(hold.size, round(y)), owed: isStill ? hold.owed : 0, isClean: hold.isClean && isStill
            };
        }
        if (!isCovered(snapshot)) return planReturn(snapshot, hold);
        // Also when there is nothing left to hold.
        if (!hold.isClean) covering.isDoubtful = true;
        return hold.isOpening || hold.size > 0.5 || hold.owed > 0.5 ? hold : null;
    }

    // The keyboard has closed. The page is held once more, where it was before the
    // input, for the return within the same task; or not any longer.
    function planReturn({ scroll: { y }, identity }, hold) {
        const size = round(y - hold.seen);
        if (size <= 1) return null;
        const isCertain = hold.isClean && hold.frame === identity.frameKey;
        return isCertain ? { ...hold, from: 0, size, owed: 0, isReturning: true } : null;
    }

    const canHold = ({ chatStack }, { isReturnRejected = false }) => Boolean(chatStack.canHold) && !isReturnRejected;

    // The margin that closes a gap, from the one that is in effect now. That way
    // it settles by itself, and a rule that does not work cannot make it grow.
    // The gap ends between 0 and 1: nothing may ever overlap.
    // freed: what becomes free above it in the same step.
    function planLift(target, applied, freed = 0) {
        const { nodeId, margin } = target;
        if (nodeId === null || margin === null || target.gap === null) return null;
        const gap = round(target.gap + freed);
        const original = applied?.nodeId === nodeId ? applied.original : margin;
        const next = gap >= 0 && gap < 1 ? margin : Math.min(original, Math.ceil(round(margin - gap)));
        return { nodeId, original, margin: next, saved: margin - next };
    }

    function planLifts({ chatStack }, applied, scale = chatStack.playerBlock?.scale) {
        if (!chatStack.isClear) return { stack: null, block: null, saved: 0, lifted: 0 };
        const stack = planLift(chatStack.stack, applied?.stack,
            chatStack.playerBlock ? chatStack.playerBlock.reach * (chatStack.playerBlock.scale - scale) : 0);
        const block = planLift(chatStack.block, applied?.block);
        const sum = (read) => [stack, block].reduce((total, lift) => total + (lift ? read(lift) : 0), 0);
        return {
            stack, block,
            saved: sum((lift) => lift.saved), // compared with how it is now
            lifted: sum((lift) => lift.original - lift.margin) // compared with the page without it
        };
    }

    // The height that fits when the page is at its top, wherever it is now.
    const planRest = (snapshot, viewportHeight, saved) => calculateNativeChatLayout({
        viewportWidth: snapshot.clientViewport.width,
        viewportHeight,
        chatTop: round(snapshot.elements.nativeChat.rect.top + getFlow(snapshot) - saved)
    });

    // The height without a keyboard is that of the page at its top (rest). Further
    // down it would end the chat above where it ends without the correction, up to
    // out of sight. While typing, the bottom therefore stays at the visible bottom
    // for as long as the chat, uncorrected, reaches down to it, and after that where
    // the uncorrected chat ends (natural). So it never grows beyond its own end.
    // The same is held on to when the keyboard closes, or the correction starts, so
    // far down that rest would take the chat out of sight; scrolling back to the top
    // leads from there to rest without a jump.
    function planHeight(snapshot, { saved, lifted }, applied, original, hold) {
        const { visualViewport: view, elements, chatStack } = snapshot;
        const shift = hold ? getShift(hold, snapshot.scroll.y) : 0;
        const top = elements.nativeChat.rect.top - saved + shift - (chatStack.shift ?? 0);
        const natural = Math.floor(original + lifted);
        const available = Math.floor(round(
            view.offsetTop + Math.min(view.height, getVisibleHeight(snapshot)) - chatStack.bottomInset - top - BOTTOM_GAP));
        const full = planRest(snapshot, getFullHeight(snapshot), saved).maxChatHeightPx;
        if (isShort(snapshot)) {
            const limit = Math.max(full, natural);
            const height = Math.min(Math.max(available, Math.min(MIN_HEIGHT, natural)), limit);
            const rule = height > available ? 'minimum' : height < available ? 'limit' : 'follow';
            return { height, rule };
        }
        const rest = planRest(snapshot, getUsableHeight(snapshot), saved).maxChatHeightPx;
        const isOutOfReach = top + full - view.offsetTop < MIN_HEIGHT;
        const mayHold = applied?.rule === 'held' || ((!applied || applied.isFollowing) && isOutOfReach);
        const height = Math.min(available, natural);
        return mayHold && height > rest ? { height, rule: 'held' } : { height: rest, rule: 'rest' };
    }

    // Returns a reason code, or null when the correction may stay. Reads only
    // what the correction does not change.
    function findBlock(snapshot) {
        if (!isPortrait(snapshot)) return 'not-portrait';
        const chatState = classifyChatState(snapshot);
        if (chatState !== 'OPEN') return `chat:${chatState}`;
        const player = snapshot.elements.player.rect;
        const chat = snapshot.elements.nativeChat.rect;
        if (!(player.width > 0 && player.height > 0)) return 'player-collapsed';
        if (chat.top < player.top + player.height / 2 ||
            chat.left >= player.left + player.width) return 'chat-not-below-player';
        const { saved } = planLifts(snapshot, null);
        const height = isShort(snapshot) ? getFullHeight(snapshot) : getUsableHeight(snapshot);
        // While zoomed in, an applied correction simply stays as it is.
        const rest = isZoomed(snapshot) ? { active: true } : planRest(snapshot, height, saved);
        return rest.active ? null : rest.reason;
    }

    // circumstances: { restScroll, isManual, isSettled, now, origin, isReturnRejected }:
    // the scroll offset before the keyboard, whether the user scrolls, whether
    // nothing has moved for a while, the time, what the last return has left
    // ({ y, seen }), and whether returning has failed on this page.
    function plan(snapshot, applied, circumstances = {}) {
        if (applied && isZoomed(snapshot)) return applied;
        const { scale, isScaleRejected } = planScale(snapshot, applied, canHold(snapshot, circumstances));
        const covering = planCovering(snapshot, applied, circumstances);
        const hold = planHold(snapshot, applied, scale, covering, circumstances);
        const lifts = planLifts(snapshot, applied, scale);
        // The height of the chat itself can be read only before it is changed.
        const original = applied?.original ?? snapshot.elements.nativeChat.rect.height;
        const { height, rule } = planHeight(snapshot, lifts, applied, original, hold);
        const isDependent = isShort(snapshot) || rule === 'held'; // on the scroll position
        return {
            height, rule, original, stack: lifts.stack, block: lifts.block,
            scale, isScaleRejected, playerNodeId: snapshot.chatStack.playerBlock?.nodeId ?? null, hold,
            covering, typist: getTypist(snapshot),
            isDependent, isFollowing: isDependent || hold !== null, spacer: 0,
            // What became of the scrolling when the keyboard closed last.
            outcome: covering ? null : hold ? 'returning' : applied?.hold ? describeEnd(snapshot, applied.hold) : applied?.outcome ?? null
        };
    }

    const describeEnd = ({ scroll: { y } }, { seen }) => (y - seen > 1 ? 'not-certain' : null);

    // Without the hold, whatever else there is.
    const withoutHold = (values, outcome) => ({ ...values, hold: null, isFollowing: values.isDependent, outcome });

    // The return to where the page was scrolled before the input, without moving
    // what is seen: a spacer takes the place of the hold, then the browser may keep
    // what is visible in place (scroll anchoring), then the spacer goes. The last
    // step is the one that changes the scroll position. stop: takes the spacer
    // away without that.
    function toReturn(values) {
        const spacer = values.hold.size;
        const base = withoutHold(values, null);
        const step = (changes) => toOperations({ ...base, ...changes });
        return {
            to: values.hold.seen,
            steps: [
                step({ spacer, isFollowing: true }), step({ spacer, isFollowing: false }), step({ isFollowing: false })
            ],
            stop: step({ isFollowing: true })
        };
    }

    // positions: { scrollY, tops: [...] }, before and after a step. Returns a
    // reason code, or null when it is as it has to be.
    function findReturnFailure(before, after, to) {
        const isMoved = after.tops.some((top, index) => !isSamePlace(top, before.tops[index]));
        if (isSamePlace(after.scrollY, to)) return isMoved ? 'moved' : null;
        if (to === before.scrollY) return 'scrolled-early';
        return isSamePlace(after.scrollY, before.scrollY) ? 'not-anchored' : 'wrong-distance';
    }

    const isLifted = (lift) => lift !== null && lift.margin < lift.original;

    // Returns a reason code, or null when there is something to improve.
    function findStartBlock(snapshot) {
        if (isZoomed(snapshot)) return 'zoomed';
        if (!isCovered(snapshot) && isTight(snapshot)) return 'insufficient-height';
        const { height, stack, block } = plan(snapshot, null);
        const isSame = Math.abs(snapshot.elements.nativeChat.rect.height - height) <= TOLERANCE_PX;
        return isSame && !isLifted(stack) && !isLifted(block) ? 'already-fits' : null;
    }

    // The marker comes last, so a rule never matches without its value.
    const toOperations = ({ height, stack, block, scale, hold, isFollowing, spacer }) => [
        { target: 'nativeChat', kind: 'property', name: '--ynv-chat-height', value: `${height}px` },
        { target: 'nativeChat', kind: 'attribute', name: 'data-ynv-chat-fit', value: 'active' },
        ...[['chatStack', stack], ['chatBlock', block]].filter(([, lift]) => isLifted(lift)).flatMap(([target, lift]) => [
            { target, kind: 'property', name: '--ynv-chat-margin', value: `${lift.margin}px` },
            { target, kind: 'attribute', name: 'data-ynv-chat-lift', value: 'active' }
        ]),
        ...(scale < 1 ? [
            { target: 'playerBlock', kind: 'property', name: '--ynv-chat-scale', value: String(scale) },
            { target: 'playerBlock', kind: 'attribute', name: 'data-ynv-chat-shrink', value: 'active' }
        ] : []),
        ...(hold && hold.size > 0 ? [
            { target: 'watchRoot', kind: 'property', name: '--ynv-chat-hold-from', value: `${hold.from}px` },
            { target: 'watchRoot', kind: 'property', name: '--ynv-chat-hold-size', value: `${hold.size}px` },
            { target: 'watchRoot', kind: 'attribute', name: 'data-ynv-chat-hold', value: 'active' }
        ] : []),
        // The document itself, as long as both of the next two are there.
        ...(spacer > 0 && isFollowing ? [{ target: 'page', kind: 'attribute', name: 'data-ynv-chat-still', value: 'active' }] : []),
        ...(spacer > 0 ? [
            { target: 'watchRoot', kind: 'property', name: '--ynv-chat-spacer', value: `${spacer}px` },
            { target: 'watchRoot', kind: 'attribute', name: 'data-ynv-chat-spacer', value: 'active' }
        ] : []),
        ...(isFollowing
            ? [{ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-chat-follow', value: 'active' }] : [])
    ];

    // Why the applied correction does not work, or does harm; null when it is fine.
    function findFailure(snapshot, { values, before, confirmed }) {
        const { elements, chatStack, stage } = snapshot;
        if (isZoomed(snapshot)) return null;
        const chat = elements.nativeChat.rect;
        if (Math.abs(chat.height - values.height) > TOLERANCE_PX) return 'height-not-effective';
        // The input is at the bottom of the frame inside.
        if (Math.max(bottom(stage.chatIframe.rect), chatStack.contentBottom) > bottom(chat) + TOLERANCE_PX) {
            return 'content-outside-chat';
        }
        if (confirmed) return null;
        if ([[values.stack, chatStack.stack], [values.block, chatStack.block]].some(([lift, { gap }]) =>
            isLifted(lift) && gap !== null && gap < -TOLERANCE_PX)) return 'overlap';
        if (chatStack.isChatCovered) return 'covered';
        if (elements.player.rect.height < before.elements.player.rect.height * values.scale / 2) return 'player-collapsed';
        return null;
    }

    // Closing the chat or turning the phone is not a failure of the correction.
    const isOrdinaryPause = (snapshot, block) => block === 'not-portrait' || block.startsWith('chat:');

    const describeCondition = ({ clientViewport, elements, chatStack }) =>
        JSON.stringify([clientViewport.width, elements.player.rect.height / (chatStack.playerBlock?.scale ?? 1)].map(Math.round));

    // In page coordinates: scrolling alone does not change the situation, except
    // with a keyboard, when its end has to be waited for.
    function describeSituation(snapshot) {
        const { identity, clientViewport, visualViewport, elements, scroll, chatStack } = snapshot;
        const flow = getFlow(snapshot);
        const box = ({ status, nodeId, rect } = {}) =>
            [status, nodeId, rect && [rect.top + flow, rect.left, rect.width, rect.height].map(Math.round)];
        return JSON.stringify([
            identity.rootKey, identity.frameKey, clientViewport.width, clientViewport.height > clientViewport.width,
            Math.round(visualViewport.height ?? 0), isCoveredSafely(snapshot),
            isCoveredSafely(snapshot) ? Math.round(scroll.y) : null,
            box(elements.player), box(elements.nativeChat),
            Math.round(chatStack.bottomInset ?? 0),
            [chatStack.stack, chatStack.block].map((target) => target && Math.round(target.gap ?? -1))
        ]);
    }
    const isCoveredSafely = (snapshot) => snapshot.chatStack.status === 'MEASURED' &&
        snapshot.visualViewport.status === 'MEASURED' && isCovered(snapshot);

    const api = {
        FEATURE, findBlock, findStartBlock, plan, toOperations, toReturn, withoutHold, findReturnFailure, findFailure, isOrdinaryPause,
        describeCondition, describeSituation, isCovered: isCoveredSafely
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewChatFitPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
