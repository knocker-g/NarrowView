// Pure rules for the details and the closed chat of a portrait watch page: the
// whole title, the name of the channel, two cards that look alike, the control that shows more of the
// description, and the area in which the closed chat can be opened. Each one is
// judged, applied and withdrawn on its own.
//
// The cards are only painted: neither a size nor a position changes, so that the
// corrections of the width and of the chat measure the same page as without them.
// Nothing is hidden, moved in the document or operated.
(function (global) {
    const isNode = typeof require === 'function';
    const { NARROW_VIEWPORT_MAX_WIDTH_PX: MAX_WIDTH } = isNode
        ? require('./native-chat-layout-core.js') : global.YouTubeNarrowViewNativeChatLayoutCore;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;

    const { planSurface, isDistinct } = isNode ? require('./surface-color.js') : global.YouTubeNarrowViewSurfaceColor;

    const SPREAD_PX = 8; // of the card around the details
    const MIN_SPREAD_PX = 4; // with less, text would touch the edge
    const EDGE_PX = 2; // stays free beside the page and the neighbours
    const CARD_RADIUS_PX = 8; // a frame that is at least this round is a card already
    const HIT_TOLERANCE_PX = 4;
    const ENTRY_GAP_PX = 8; // the page itself is seen between the details and the entry
    const MAX_CLOSED_HEIGHT_PX = 160; // higher than this it is not a closed chat

    // Where these corrections work at all. Reads nothing that they change.
    function findScopeBlock({ clientViewport: view, column }) {
        if (view.width > MAX_WIDTH) return 'wide-viewport';
        if (!(view.width < view.height || column.isScreenPortrait === true)) return 'not-portrait';
        return column.isSingle ? null : 'not-single-column';
    }

    const attribute = (target, name) => ({ target, kind: 'attribute', name: `data-ynv-${name}`, value: 'active' });
    const property = (target, name, value) => ({ target, kind: 'property', name: `--ynv-${name}`, value: `${value}px` });
    const surfaceOf = (target, value) => ({ target, kind: 'property', name: '--ynv-card-surface', value });

    // watch: the readings that make another decision worthwhile. findScope: only for
    // rules of another page than the portrait one.
    function createPolicy({ feature, part, watch, findScope = findScopeBlock, findBlock = () => null, ...rules }) {
        const describe = (snapshot) => JSON.stringify([
            snapshot.identity.rootKey, snapshot.identity.frameKey, snapshot.clientViewport.width,
            snapshot.elements[part]?.nodeId, Math.round(snapshot.elements[part]?.rect?.width ?? 0),
            snapshot.parts?.[rules.reading]?.status === 'MEASURED' ? watch(snapshot) : null
        ]);
        return Object.freeze({
            FEATURE: feature,
            findBlock: (snapshot) => findScope(snapshot) ?? findBlock(snapshot),
            describeSituation: describe,
            describeCondition: describe,
            // None of them can cause what blocks them.
            isForeign: () => true,
            isOrdinaryPause: () => true,
            ...rules
        });
    }

    // The details are above a chat that is seen: what makes them higher would push the
    // chat, and its input, out of view. That can become true later: the chat may be
    // added, shown or moved at any time.
    const findPushedChat = ({ elements: { details, nativeChat: chat } }) =>
        (chat.status === 'MEASURED' && details.rect.top < chat.rect.top ? 'above-chat' : null);

    // --- the title ---

    const titleText = createPolicy({
        feature: 'titleText', part: 'title', reading: 'title',
        watch: ({ parts: { title } }) => [title.isCut, title.isCutAround],
        findBlock: findPushedChat,
        findStartBlock: ({ parts: { title } }) => (title.isCut ? null : 'not-cut'),
        // A page could move the chat because of the longer title. That is counted as a
        // failure, and taken back when the chat stays there without it.
        isForeign: (block) => block !== 'above-chat',
        plan: () => ({}),
        toOperations: () => [attribute('title', 'title')],
        findFailure: ({ parts: { title } }) => (title.isCut ? 'still-cut'
            : title.isCutAround ? 'cut-around' : title.isSpilling ? 'spilling' : null)
    });

    // --- the name of the channel ---

    // The buttons beside the name take their width first, and the name gets what is
    // left. When a part of it is cut off, the buttons go on in the next line.
    const channelRow = createPolicy({
        feature: 'channelRow', part: 'channel', reading: 'channel',
        watch: ({ parts: { channel } }) => [channel.isKnown, channel.isCut, Math.round(channel.lead)],
        findBlock: findPushedChat,
        findStartBlock: ({ parts: { channel } }) => (!channel.isKnown ? 'unknown-structure' : channel.isCut ? null : 'not-cut'),
        isForeign: (block) => block !== 'above-chat',
        // What comes before the name stays in its line.
        plan: ({ parts: { channel } }) => (channel.isKnown ? { lead: Math.ceil(channel.lead) } : null),
        toOperations: ({ lead }) => [property('channel', 'channel-lead', lead), attribute('channel', 'channel-row')],
        findFailure({ parts: { channel }, column, overflow }, { before, confirmed }) {
            if (channel.isCut) return 'still-cut';
            if (confirmed) return null; // what changes later has another cause
            const isLost = before.column.controls.reachable.some((id) => column.controls.unreachable.includes(id));
            if (isLost) return 'controls-lost';
            return overflow.document.overflowX > before.overflow.document.overflowX + 1 ? 'page-wider' : null;
        }
    });

    // --- the cards ---

    // The card is the box of the details plus one shadow without blur: spread is
    // half of its extra width, and the offsets move it towards the side with room.
    // bandAbove: what stays free towards the neighbour above.
    function planSpread({ room, excess }, bandAbove = EDGE_PX) {
        const [left, right, above, below] = [['left', EDGE_PX], ['right', EDGE_PX], ['top', bandAbove], ['bottom', EDGE_PX]]
            .map(([side, edge]) => Math.max(0, Math.floor(room[side] - edge)));
        let l = Math.min(SPREAD_PX, left);
        // Content that sticks out, as far as there is room for it.
        let r = Math.min(right, Math.max(SPREAD_PX, excess > 0 ? Math.ceil(excess) + EDGE_PX : 0));
        if (above + below < l + r) l = r = Math.min(l, r, Math.floor((above + below) / 2));
        if (Math.min(l, r) < MIN_SPREAD_PX) return null;
        const spread = (l + r) / 2;
        const top = Math.min(Math.max(spread, l + r - below), above);
        return { x: (r - l) / 2, y: spread - top, spread };
    }

    // The page itself is seen between the card and the closed chat above it, unless the
    // card would become narrower because of that.
    function planCard({ parts: { detailsBox, chatFrame } }) {
        const card = planSpread(detailsBox);
        if (!card || !(chatFrame.status === 'MEASURED' && chatFrame.isCollapsed)) return card;
        const apart = planSpread(detailsBox, ENTRY_GAP_PX);
        return apart?.spread === card.spread ? apart : card;
    }

    // Whether the entry of the page's only chat can be a card of its own below the
    // others: the surface of the details then ends before it. How far that end is from
    // the end of the details, or null.
    function planCut({ parts: { chatEntry: entry }, elements: { details, chatEntry } }, card) {
        if (!card || entry?.status !== 'MEASURED' || entry.chats !== 1) return null;
        if (!entry.isLast || entry.gapAbove < ENTRY_GAP_PX) return null;
        const below = details.rect.top + details.rect.height - chatEntry.rect.top;
        return Math.round((below + ENTRY_GAP_PX + card.spread + card.y) * 10) / 10;
    }

    const detailsCard = createPolicy({
        feature: 'detailsCard', part: 'details', reading: 'detailsBox',
        watch: (snapshot) => {
            const card = planCard(snapshot);
            return [card, snapshot.parts.description.status, planCut(snapshot, card), planSurface(snapshot.parts.detailsBox)];
        },
        findStartBlock({ parts: { detailsBox } }) {
            // A background that looks like the page around it makes no card.
            if ((detailsBox.isPainted && isDistinct(detailsBox)) || detailsBox.hasShadow) return 'already-card';
            return planSpread(detailsBox) ? null : 'no-room';
        },
        plan(snapshot, applied) {
            const { parts: { detailsBox, description, chatEntry }, elements } = snapshot;
            const card = planCard(snapshot);
            if (!card) return null;
            // A painted description would be a card inside of the card.
            const isSame = applied && applied.descriptionId === elements.description.nodeId;
            const isFlat = isSame ? applied.isFlat : description.status === 'MEASURED' && description.isPainted;
            const wasCut = Boolean(applied) && applied.cut !== null;
            // A box before the content that the page uses itself is not taken over.
            const cut = wasCut || !detailsBox.hasPseudo ? planCut(snapshot, card) : null;
            return {
                ...card, surface: planSurface(detailsBox), isFlat, descriptionId: elements.description.nodeId, cut,
                isStatic: wasCut ? applied.isStatic : detailsBox.isStatic,
                // An entry that already looks like a card stays as it is.
                isEntryBare: wasCut ? applied.isEntryBare
                    : cut !== null && !(chatEntry.radius >= CARD_RADIUS_PX && isDistinct(chatEntry))
            };
        },
        toOperations: ({ x, y, spread, surface, isFlat, cut, isStatic, isEntryBare }) => [
            surfaceOf('details', surface), // the entry is within the details
            property('details', 'card-x', x), property('details', 'card-y', y), property('details', 'card-spread', spread),
            ...(cut === null ? [attribute('details', 'details-card')] : [
                property('details', 'card-cut', cut), attribute('details', 'details-split'),
                ...(isStatic ? [attribute('details', 'split-base')] : []),
                ...(isEntryBare ? [attribute('chatEntry', 'entry-card')] : [])
            ]),
            ...(isFlat ? [attribute('description', 'flat')] : [])
        ],
        findFailure: ({ parts: { detailsBox } }, { values }) =>
            ((values.cut === null ? detailsBox.hasShadow : detailsBox.hasPseudoShadow) ? null : 'not-effective')
    });

    const chatCard = createPolicy({
        feature: 'chatCard', part: 'nativeChat', reading: 'chatFrame',
        watch: ({ parts: { chatFrame } }) => [chatFrame.isCollapsed, planSurface(chatFrame)],
        // The background is only seen while it is closed.
        findStartBlock({ parts: { chatFrame } }) {
            const { radius, border, hasShadow, isPainted, isCollapsed } = chatFrame;
            const isCard = isCollapsed ? isDistinct(chatFrame) : border > 0 || hasShadow || isPainted;
            return radius >= CARD_RADIUS_PX && isCard ? 'already-card' : null;
        },
        // What the page paints itself stays, so that there is never a second frame.
        plan: ({ parts: { chatFrame } }, applied) => ({
            hasRing: applied ? applied.hasRing : !(chatFrame.border > 0) && !chatFrame.hasShadow,
            surface: planSurface(chatFrame)
        }),
        toOperations: ({ hasRing, surface }) => [
            surfaceOf('nativeChat', surface),
            attribute('nativeChat', 'chat-card'),
            ...(hasRing ? [attribute('nativeChat', 'chat-ring')] : [])
        ],
        findFailure: ({ parts: { chatFrame } }) => (chatFrame.radius >= CARD_RADIUS_PX ? null : 'not-effective')
    });

    // --- more or less of the description ---

    const descriptionToggle = createPolicy({
        feature: 'descriptionToggle', part: 'descriptionToggle', reading: 'descriptionToggle',
        watch: ({ parts: { descriptionToggle: { isCut, isOnText } } }) => [isCut, isOnText],
        findStartBlock: ({ parts: { descriptionToggle: { isCut, isOnText } } }) => (isCut || isOnText ? null : 'fits'),
        plan: () => ({}),
        toOperations: () => [attribute('descriptionToggle', 'more')],
        findFailure: ({ parts: { descriptionToggle: { isCut, isOnText } } }) =>
            (isCut ? 'still-cut' : isOnText ? 'still-on-text' : null)
    });

    // --- opening the closed chat ---

    // Only for the control in the frame of the chat itself. What the details show for a
    // closed chat is never changed: nothing tells for sure what a control there does.

    const chatToggle = createPolicy({
        feature: 'chatToggle', part: 'chatToggle', reading: 'chatToggle',
        watch: ({ parts: { chatToggle: { sides, others, height } } }) => [sides.map(Math.round), others, Math.round(height)],
        findBlock(snapshot) {
            const state = classifyChatState(snapshot);
            if (state !== 'COLLAPSED') return `chat:${state}`;
            // Its area is measured in pixels. Until the column has its final width, it
            // could stick out and count as content that needs more room.
            if (snapshot.overflow.document.overflowX > 1) return 'page-too-wide';
            const { height, others } = snapshot.parts.chatToggle;
            if (height > MAX_CLOSED_HEIGHT_PX) return 'not-closed';
            return others > 0 ? 'other-controls' : null;
        },
        findStartBlock({ parts: { chatToggle: { sides, hits, hasPseudo } } }) {
            if (sides.some((side) => side < -1)) return 'outside-frame';
            const isSame = sides.every((side) => side <= HIT_TOLERANCE_PX);
            if (isSame || (hits.TOGGLE > 0 && hits.FRAME === 0)) return 'hit-matches';
            return hasPseudo ? 'pseudo-in-use' : null;
        },
        plan: ({ parts: { chatToggle: { sides, borders, isStatic } } }, applied) => ({
            // From the inner edge of the border, where such a box is placed from.
            insets: sides.map((side, index) => -Math.floor((Math.max(0, side) + borders[index]) * 10) / 10 + 0),
            isStatic: applied ? applied.isStatic : isStatic
        }),
        toOperations: ({ insets, isStatic }) => [
            ...['top', 'right', 'bottom', 'left'].map((side, index) => property('chatToggle', `hit-${side}`, insets[index])),
            ...(isStatic ? [attribute('chatToggle', 'chat-hit-base')] : []),
            attribute('chatToggle', 'chat-hit')
        ],
        // The only block it could cause itself.
        isForeign: (block) => block !== 'page-too-wide',
        isOrdinaryPause: (snapshot, block) => block !== 'page-too-wide',
        // Points that are out of view or covered tell nothing.
        findFailure: ({ parts: { chatToggle: { hits } } }) => (hits.FRAME > 0 ? 'hit-not-effective' : null)
    });

    const api = {
        POLICIES: Object.freeze([titleText, channelRow, detailsCard, descriptionToggle, chatCard, chatToggle]), createPolicy, findScopeBlock, planSpread
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewWatchDetailsPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
