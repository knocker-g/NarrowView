// Trial build only: how the page has arranged the player, the chat and the playlist, and
// what is wrong with that. In theatre mode the page places an open chat beside the player
// whatever the width of the screen is, so what it says about its own layout is read too.
// Like control-reads.js, whose tools it uses, it reads and does nothing else.
(function (window) {
    // What the watch page tells about its layout, as attributes without contents.
    const FLAGS = Object.freeze([
        'theater', 'fullscreen', 'full-bleed-player', 'default-layout', 'is-single-column', 'is-two-columns_', 'fixed-panels',
        'panels-beside-player', 'watch-while-panels-active', 'squeezeback', 'panel-expanded', 'live-chat-present-and-expanded',
        'playlist-panel-expanded', 'engagement-panel-expanded', 'i-max-theater-mode', 'smaller-chat-min-height', 'split-scroll',
        'fixed-panel-expanded', 'full-window-mode_'
    ]);
    const BOXES = Object.freeze({
        bleed: '#full-bleed-container', panels: '#panels-full-bleed-container', columns: '#columns', primary: '#primary', secondary: '#secondary'
    });
    const TOLERANCE_PX = 1;
    const NARROW_SHARE = 0.5; // of the page, outside of fullscreen
    const MAX_AROUND = 8;

    function createLayoutReads({ window: page, adapter, tools }) {
        const {
            attempt, inOneReading, find, tokenOf, outwards, styleOf, rectOf, isRendered, compact, readView, readEdges, readRelation, classifyChat, round
        } = tools;
        const { document } = page;
        const boxOf = (element) => (element && isRendered(element) ? compact(rectOf(element)) : null);
        const placeOf = (kind, { right, bottom }) => (kind !== 'NONE' ? 'FS' : right < bottom ? 'PORTRAIT' : 'LANDSCAPE');

        // Fixed words for what a person would see. Boxes are [left, top, width, height].
        function findProblems({ place, view: [width, height], boxes: { player, video, chat }, chatState, isChatFixed }) {
            const right = (box) => box[0] + box[2];
            const bottom = (box) => box[1] + box[3];
            const isOpen = chatState === 'OPEN' && chat;
            return [
                player && place !== 'FS' && player[2] < width * NARROW_SHARE && 'PLAYER_NARROW',
                player && video && (video[0] < player[0] - TOLERANCE_PX || right(video) > right(player) + TOLERANCE_PX) && 'VIDEO_BEYOND_PLAYER',
                isOpen && player && place === 'PORTRAIT' && chat[0] >= right(player) - TOLERANCE_PX && 'CHAT_BESIDE_PLAYER',
                isOpen && isChatFixed && 'CHAT_FIXED',
                isOpen && place === 'FS' && bottom(chat) > height + TOLERANCE_PX && `CHAT_BELOW_VIEW:${round(bottom(chat) - height)}`,
                isOpen && place === 'FS' && chat[1] > TOLERANCE_PX && `CHAT_GAP_ABOVE:${round(chat[1])}`,
                document.documentElement.scrollWidth > width + TOLERANCE_PX && 'PAGE_TOO_WIDE'
            ].filter(Boolean);
        }

        // What decides where the chat is: its own style, and the boxes up to the watch page.
        function readChat(chat, root) {
            const { position, minHeight, maxHeight } = styleOf(chat);
            const path = [];
            for (const box of outwards(chat.parentNode, root)) {
                if (path.length >= MAX_AROUND) break;
                const style = styleOf(box);
                const edges = Object.entries(readEdges(box)).map(([name, sides]) => `${name}:${sides.join('/')}`);
                path.push([tokenOf(box), boxOf(box)?.join(',') ?? '-', style.display, /flex/.test(style.display) && style.flexDirection,
                    style.position !== 'static' && style.position, style.overflowX !== 'visible' && `over-${style.overflowX}`, ...edges]
                    .filter(Boolean).join(' '));
            }
            return { position, minHeight, maxHeight, ...readEdges(chat), path };
        }

        const read = () => inOneReading(() => {
            const root = adapter.resolve('watchRoot')?.element ?? null;
            const [player, video, chat, list] = ['player', 'video', 'nativeChat', 'playlist'].map(find);
            const view = readView();
            const visual = page.visualViewport;
            const layout = {
                place: placeOf(adapter.readFullscreenKind(), view),
                view: [view.right, view.bottom],
                visible: visual ? [visual.width, visual.height, visual.scale].map(round) : null,
                flags: root ? FLAGS.filter((name) => root.getAttribute(name) !== null) : [],
                chatState: attempt(() => classifyChat(chat)),
                listState: !list ? 'NONE' : !isRendered(list) ? 'HIDDEN' : list.getAttribute('collapsed') !== null ? 'COLLAPSED' : 'SHOWN',
                boxes: Object.fromEntries(Object.entries({
                    player, video, chat, list, ...Object.fromEntries(Object.entries(BOXES).map(([name, selector]) => [name, root?.querySelector(selector)]))
                }).map(([name, element]) => [name, attempt(() => boxOf(element))])),
                isChatFixed: Boolean(chat && isRendered(chat) && styleOf(chat).position === 'fixed')
            };
            return {
                ...layout, problems: attempt(() => findProblems(layout), ['UNREADABLE']),
                chat: chat && root && isRendered(chat) ? attempt(() => readChat(chat, root)) : null,
                relation: attempt(() => readRelation(chat, list))
            };
        });

        return { read };
    }

    window.YouTubeNarrowViewLayoutReads = { FLAGS, createLayoutReads };
})(window);
