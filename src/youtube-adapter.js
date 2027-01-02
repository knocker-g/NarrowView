// The only file that knows YouTube DOM structure. Read-only: it never writes
// to the page and never reaches inside the chat iframe.
(function (global) {
    // UNCONFIRMED on real devices. watchRoot / nativeChat / chatIframe come from
    // the LiveFlow handoff; the others are candidates to verify by diagnosis.
    // Use compound selectors only. Earlier candidates take precedence.
    const SELECTORS = Object.freeze({
        watchRoot: Object.freeze(['ytd-watch-flexy']),
        pageManager: Object.freeze(['ytd-page-manager']),
        app: Object.freeze(['ytd-app']),
        player: Object.freeze(['#movie_player', 'ytd-player']),
        video: Object.freeze(['video.html5-main-video']),
        details: Object.freeze(['ytd-watch-metadata']),
        nativeChat: Object.freeze(['ytd-live-chat-frame#chat', 'ytd-live-chat-frame']),
        chatIframe: Object.freeze(['iframe#chatframe']),
        playlist: Object.freeze(['ytd-playlist-panel-renderer#playlist', 'ytd-playlist-panel-renderer'])
    });
    // The main column of a watch page, and the container it is laid out in.
    // Confirmed on a device; the ids are common, so the parent has to match too.
    const COLUMN = Object.freeze({ selector: '#primary', parentId: 'columns' });
    const MAX_CONTROLS = 60;
    const MAX_CONTROL_BOXES = 60;
    const CONTROLS = 'button, a';
    const HEADER = '#masthead-container';
    // The line of the details that tells views, date and tags. The structure is that of
    // the style sheet served in December 2026: one line that never breaks, in a box that
    // cuts it off. Seen on a device: a link at its end.
    const INFO_ROW = 'ytd-watch-info-text';
    const INFO_BOX = '#info-container';
    // Boxes of one line can be a little lower than what is in them; a line that is cut
    // off is missing more.
    const LINE_TOLERANCE_PX = 4;
    const MAX_BETWEEN = 300;
    const MAX_VIEWPORTS = 8;
    const STACK_BOXES = Object.freeze(['chatStack', 'chatBlock', 'playerBlock']);
    // Parts of the details and of the closed chat. Candidates, not confirmed on a
    // device: a part that is not found, or found twice, is left alone.
    // chatEntry is what the details show for a chat that is closed and has no box of
    // its own; entryToggle is the page's own control in it.
    const PARTS = Object.freeze({
        title: 'h1',
        description: '#description',
        descriptionToggle: '#expand, #collapse',
        chatToggle: 'button, a, tp-yt-paper-button',
        chatEntry: 'yt-video-metadata-carousel-view-model',
        entryToggle: '*',
        channel: '#owner'
    });
    const PART_NAMES = Object.freeze(Object.keys(PARTS));
    const CHAT_TOGGLE_BOX = '#show-hide-button';
    const ENTRY_BOX = '#teaser-carousel';
    // The row of the channel: the names, and the box between them and the row.
    const CHANNEL_BOX = 'ytd-video-owner-renderer';
    const CHANNEL_NAMES = '#upload-info';
    const MAX_NAME_BOXES = 24;
    const MAX_LAYERS = 4;
    const ENTRY_HEADING = 'yt-carousel-title-view-model';
    const SIDE_DRAWER = 'tp-yt-app-drawer';
    const MAX_TITLE_BOXES = 12;
    const MAX_TEXTS = 300;
    const NO_NEIGHBOUR = 1000; // room when nothing follows
    const HOLD_MARKER = 'data-ynv-chat-hold';
    const FOLLOW_MARKER = 'data-ynv-chat-follow';
    const GRID_MARKER = 'data-ynv-fullscreen-grid';
    const DOM_VIDEO_ID_ATTRIBUTE = 'video-id';
    const THEME_ATTRIBUTE = 'dark'; // of the document
    // How the page has arranged player and chat: names of its public script of December 2026,
    // which were seen on a device. The width is the one it keeps for its panels.
    const ARRANGEMENT = Object.freeze({ isTheatre: 'theater', isFixed: 'fixed-panels', isSingle: 'is-single-column' });
    const PANEL_WIDTH = '--ytd-watch-flexy-sidebar-width';
    const THEATRE_MARKER = 'data-ynv-theatre-chat';
    // The box of a single column in which the page puts playlist and chat.
    const BELOW = '#below';
    const CHAT_BLOCK = '#chat-container';
    const BELOW_MARKER = 'data-ynv-panel-below';
    const ORDER_MARKER = 'data-ynv-page-order';
    const ELEMENTS = Object.freeze(['player', 'video', 'details', 'nativeChat', 'playlist']);
    const BASE_ELEMENTS = Object.freeze(['player', 'video', 'nativeChat']);
    const RELEVANT_SELECTOR = Object.values(SELECTORS).flat().join(', ');
    // What a move of the page around it can have moved.
    const GEOMETRY = BASE_ELEMENTS.flatMap((name) => SELECTORS[name]).join(', ');

    // The controls of the fullscreen player. Structure and names are those of the player's
    // public script and style sheet of December 2026, and were seen on a device.
    const PLAYER_BOXES = Object.freeze({
        controlBar: '.ytp-chrome-bottom',
        controlRow: '.ytp-chrome-controls',
        leftControls: '.ytp-left-controls',
        rightControls: '.ytp-right-controls',
        gridButtons: '.ytp-fullscreen-grid-buttons-container',
        gridButton: '.ytp-fullscreen-grid-buttons-container > .ytp-button'
    });
    // The box at the right of the fullscreen player. It holds the chat, and other panels.
    const CHAT_PANEL = '#panels-full-bleed-container';
    // The page's advertisements can take the same place, and are left alone.
    const PANEL_OF_ADS = 'ytd-ads-engagement-panel-content-renderer';
    // Parts of the left side that keep their width, those that give way, and what can
    // come up above the row.
    const LEFT_PARTS = '.ytp-button:not(.ytp-chapter-title):not(.ytp-live-badge), .ytp-time-wrapper';
    const FLEXIBLE_PARTS = '.ytp-chapter-title';
    const TIME_BOX = '.ytp-time-wrapper';
    // Its class tells a live video from another one, and no size that is observed does.
    const TIME_DISPLAY = '.ytp-time-display';
    const PARTS_ABOVE = '.ytp-volume-popover, .ytp-fullscreen-quick-actions button';
    // The page hides the controls by itself after a while. The button between the
    // groups has no box then, while the others only get transparent.
    const AUTO_HIDDEN = '.ytp-autohide';
    const GRID_OPEN = '.ytp-fullscreen-grid-active, .ytp-grid-scrolling';
    const MAX_PLAYER_PARTS = 20;
    // What the corrections for a finger have to know of the player, in every layout.
    const FINGER = '(pointer: coarse)';
    const KNOWN_LOOK = '.ytp-delhi-modern';
    const FOLDED = '.ytp-xsmall-width-mode'; // some buttons are behind another one then
    // The page uses the same boxes for something else, or the corrections stand back.
    const SET_ASIDE = '.ad-showing, .ad-interrupting, .ended-mode, .ytp-player-minimized, .ytp-fullscreen-grid-active';
    const FULLSCREEN_PLACES = Object.freeze(['fullscreen', 'low']);
    const TOUCH_MARKERS = Object.freeze(['data-ynv-touch-controls', 'data-ynv-control-places']);
    const ACROSS_MARKER = 'data-ynv-seek-across';
    // From the first move of the page's own drag of the player to its end, and written on the watch page.
    const DRAGGED = '.gesture-dragging';
    const DRAG_MARKER = 'data-ynv-drag-rest';
    // The states of the watch page that seek-across.css asks for, besides the mark.
    const BESIDE_PANEL = Object.freeze(['fullscreen', 'squeezeback', 'panel-expanded']);
    const LANDSCAPE = '(orientation: landscape)';
    const ACROSS_CENTRE_PX = 24; // of the bar, from the lower edge (seek-across.css)
    const LIVE = '.ytp-live';
    const NOT_STARTED = '.unstarted-mode, .cued-mode';
    const LIVE_BAR_MARKER = 'data-ynv-live-bar';
    const TOUCH_BUTTONS = Object.freeze({
        play: '.ytp-play-button', settings: '.ytp-settings-button', fullscreen: '.ytp-fullscreen-button'
    });
    // What the page unfolds with the button for the rest, besides those that are always shown. One
    // that it does not offer now is hidden on the button itself. Others that are not known count.
    const UNFOLDS = '.ytp-expand-right-bottom-section-button';
    const UNFOLDED = '.ytp-right-controls .ytp-button:not(.ytp-subtitles-button):not(.ytp-settings-button):not(.ytp-fullscreen-button)';
    const UNFOLDED_NODES = '.ytp-autonav-toggle, .ytp-remote-button, .ytp-size-button';
    const THEATRE_BUTTON = '.ytp-size-button';
    const AUTOPLAY_BUTTON = '.ytp-autonav-toggle';
    const THEATRE_BUTTON_MARKER = 'data-ynv-theatre-button'; // it is shown or not without unfolding then
    const PLACED_PARTS = '.ytp-chrome-controls .ytp-button:not(.ytp-chapter-title):not(.ytp-live-badge), .ytp-time-wrapper';
    // The volume has its slider beside it then, in the row, and not under it.
    const VOLUME_BESIDE = '.ytp-delhi-horizontal-volume-controls';
    const SEEK_BAR = '.ytp-progress-bar-container';
    // What the page shows in fullscreen for the video (likes, share, …). The button of the
    // chat has no name of its own in it. It is the last of those that stay pressed while
    // a panel is open; the page makes it so in every public script that was looked at.
    const QUICK_ACTIONS = '.ytp-fullscreen-quick-actions';
    const PANEL_TOGGLES = 'yt-player-quick-action-buttons > toggle-button-view-model';
    const PLAYLIST_BUTTON = '.ytp-playlist-menu-button';
    // The settings menu. Its button tells whether it is open, and changes with nothing else.
    // What an item is for: its class, or how the page's picture of it begins. The same
    // list is in settings-menu.css.
    const MENU = '.ytp-settings-menu';
    const MENU_OPEN = 'aria-expanded';
    const MENU_MARKERS = Object.freeze(['data-ynv-menu-look', 'data-ynv-menu-order', 'data-ynv-menu-columns', 'data-ynv-menu-sheet', 'data-ynv-menu-centre', 'data-ynv-menu-outside', 'data-ynv-menu-close']);
    const KEYBOARD = '.ytp-probably-keyboard-focus';
    const MENU_CLASSES = Object.freeze({ audio: '.ytp-audio-menu-item, .ytp-audio-settings-menu-item', volume: '.ytp-drc-menu-item' });
    const MENU_PICTURES = Object.freeze({
        quality: 'M9 3C8.11 2.99 7.25 3.29', speed: 'M12 1c1.44 0 2.87.28 4.21.83', subtitles: 'M21.20 3.01L21 3H3L2.79 3.01',
        sleep: 'M12.33 1.00C12.22 1.00', boost: 'M11.48 2.14 3.91 6.68A6', cinematic: 'M12 .5C11.73 .5 11.48'
    });
    const MAX_MENU_ITEMS = 30;
    // Where a finger that is drawn over the player does something else: whatever can be operated,
    // has a list or belongs to an advertisement. The page can be moving along its bar without it.
    const NO_SWIPE = 'button, a, input, select, textarea, [contenteditable], [role="button"], [role="slider"], [role="menu"], [role="dialog"], ' +
        '.ytp-chrome-bottom, .ytp-popup, .ytp-fullscreen-quick-actions, .ytp-fullscreen-grid, .ytp-tooltip, .caption-window, .ytp-ce-element, .ytp-ad-module, .video-ads';
    const MENU_SHOWN = '.ytp-menu-shown, .ytp-settings-shown';
    const SEEKING = '.ytp-unified-seek-active, .ytp-fine-scrubbing-enable';
    // How the page names what it has put into its player. Anything else there is not its own.
    const PAGE_PART = /(?:^| )(?:ytp|yt|ytd|html5|iv|video|annotation|caption)-/;
    const OTHER_CONTROLS = 'button, a, input, select';

    const STATUS = Object.freeze({
        MEASURED: 'MEASURED', // valid numbers, which may be 0
        MISSING: 'MISSING', // looked for, not in the DOM
        NOT_RENDERED: 'NOT_RENDERED', // in the DOM without a layout box
        AMBIGUOUS: 'AMBIGUOUS', // several rendered matches
        UNAVAILABLE: 'UNAVAILABLE', // API or parent scope not available
        INVALID: 'INVALID', // non-finite or impossible numbers
        ERROR: 'ERROR' // the read threw; message is retained
    });

    const allFinite = (values) => values.every((value) => Number.isFinite(value));

    // Isolates one failed read from the others. The failure is reported, not hidden.
    function attempt(read) {
        try {
            return read();
        } catch (error) {
            return {
                status: STATUS.ERROR,
                error: String(error?.message ?? error),
                errorType: String(error?.name ?? 'unknown')
            };
        }
    }

    // diagnose is createDiagnosticReads of adapter-diagnostics.js: more reads for a
    // report, which the product does not have. trace, which needs it, adds them and
    // per-selector match counts to every reading.
    // isOwnOverlay names UI of this extension, which never counts as covering.
    // readsColumn adds the watch column, for a feature that changes it, and
    // readsChat what is between the player and the chat, and readsDetails the parts
    // of the details and of the closed chat.
    // readsFullscreen adds the controls of the player and the panel of the chat, only while it is in fullscreen.
    // readsTouch adds what the corrections for a finger need, only where a finger is the main input.
    // readsTheatre adds how the page has arranged player and chat, for the theatre mode of a phone.
    // watchesMore observes what only a report is about, which causes measurements that
    // the product does not have. Without it a report shows what the product would do.
    function createAdapter({
        window, document, diagnose = null, trace = false, isOwnOverlay = () => false, readsColumn = false, readsChat = false,
        readsDetails = false, readsFullscreen = false, readsTouch = false, readsTheatre = false, watchesMore = trace
    }) {
        const relevantSelector = readsColumn ? `${RELEVANT_SELECTOR}, ${COLUMN.selector}` : RELEVANT_SELECTOR;
        let diagnosis = null; // what diagnose() has made
        const nodeIds = new WeakMap();
        let nextNodeId = 1;

        function idOf(node) {
            if (!nodeIds.has(node)) nodeIds.set(node, nextNodeId++);
            return nodeIds.get(node);
        }

        const isRendered = (element) => element.getClientRects().length > 0;

        function locate(scope, selectors, accepts = () => true) {
            const candidates = trace ? { candidates: [] } : {};
            if (!scope) return { status: STATUS.UNAVAILABLE, element: null, selector: null, ...candidates };
            let unrendered = null;
            for (const selector of selectors) {
                const matches = [...scope.querySelectorAll(selector)].filter(accepts);
                const rendered = matches.filter(isRendered);
                candidates.candidates?.push({ selector, matches: matches.length, rendered: rendered.length });
                if (rendered.length > 1) {
                    return { status: STATUS.AMBIGUOUS, element: null, selector, ...candidates };
                }
                if (rendered.length === 1) {
                    return { status: STATUS.MEASURED, element: rendered[0], selector, ...candidates };
                }
                if (matches.length && !unrendered) {
                    unrendered = { status: STATUS.NOT_RENDERED, element: matches[0], selector, ...candidates };
                }
            }
            return unrendered ?? { status: STATUS.MISSING, element: null, selector: null, ...candidates };
        }

        // One reading asks for the same few boxes many times. Within it nothing of the page
        // runs, so each is looked for once; afterwards everything is forgotten.
        let located = null; // scope -> { name: found }
        function once(scope, name, look) {
            if (!located || !scope) return look();
            let known = located.get(scope);
            if (!known) located.set(scope, known = {});
            // Taken out of the page meanwhile: what is there instead has to be looked for.
            if (known[name]?.element?.isConnected === false) delete known[name];
            return known[name] ??= look();
        }
        function inOneReading(take, known = new Map()) {
            if (located) return take();
            located = known;
            try {
                return take();
            } finally {
                located = null;
            }
        }

        // One measurement with everything that is decided and written from it is one pass. It
        // runs in one piece, so nothing of the page runs in between, and what this extension
        // writes says how boxes look, not which ones there are. So which box is which is
        // looked for once in it, not again after each write, where the question alone would
        // lay out the page. Positions and sizes are never kept: only the first reading
        // begins with what was found before it, and each further one looks for everything.
        // The pass ends before the page goes on: no change of it, another video, another
        // node, a turned screen or an opened panel, can be answered from an earlier one.
        let pass = null; // { known, isRead }
        function inOnePass(work) {
            if (pass) return work();
            pass = { known: new Map(), isRead: false };
            try {
                return work();
            } finally {
                pass = null;
            }
        }
        const whichBox = (look) => inOneReading(look, pass?.known);

        const locateRoot = () => once(document, 'watchRoot', () => locate(document, SELECTORS.watchRoot));
        const locateIn = (scope, name) => once(scope, name, () => locate(scope, SELECTORS[name]));
        const locateColumn = (root) => once(root, 'column', () => locate(root, [COLUMN.selector],
            ({ parentNode }) => parentNode?.id === COLUMN.parentId));

        function measure(found) {
            const base = {
                status: found.status,
                selector: found.selector,
                nodeId: found.element ? idOf(found.element) : null,
                rect: null,
                ...(found.candidates && { candidates: found.candidates })
            };
            if (found.status !== STATUS.MEASURED) return base;
            const { top, left, width, height } = found.element.getBoundingClientRect();
            if (!allFinite([top, left, width, height]) || width < 0 || height < 0) {
                return { ...base, status: STATUS.INVALID };
            }
            return { ...base, rect: { top, left, width, height } };
        }

        function measureOverflow(element) {
            if (!element) return { status: STATUS.UNAVAILABLE };
            const { scrollWidth, clientWidth } = element;
            if (!allFinite([scrollWidth, clientWidth]) || scrollWidth < 0 || clientWidth < 0) {
                return { status: STATUS.INVALID };
            }
            return {
                status: STATUS.MEASURED,
                scrollWidth,
                clientWidth,
                overflowX: Math.max(0, scrollWidth - clientWidth)
            };
        }

        function readLayoutViewport() {
            return attempt(() => {
                const { innerWidth: width, innerHeight: height } = window;
                if (width === undefined || height === undefined) return { status: STATUS.UNAVAILABLE };
                if (!allFinite([width, height]) || width <= 0 || height <= 0) return { status: STATUS.INVALID };
                return { status: STATUS.MEASURED, width, height };
            });
        }

        // The width the page is laid out for. Unlike innerWidth, overflowing
        // content does not enlarge it.
        function readClientViewport() {
            return attempt(() => {
                const { clientWidth: width, clientHeight: height } = document.documentElement;
                if (width === undefined || height === undefined) return { status: STATUS.UNAVAILABLE };
                if (!allFinite([width, height]) || width <= 0 || height <= 0) return { status: STATUS.INVALID };
                return { status: STATUS.MEASURED, width, height };
            });
        }

        function readFullscreenKind() {
            const element = document.fullscreenElement;
            if (element === undefined) return 'UNKNOWN'; // API not available
            if (!element) return 'NONE';
            return element === document.documentElement ? 'DOCUMENT' : 'ELEMENT';
        }

        function readVisualViewport() {
            return attempt(() => {
                const viewport = window.visualViewport;
                if (!viewport) return { status: STATUS.UNAVAILABLE };
                const { width, height, offsetTop, offsetLeft, scale } = viewport;
                if (!allFinite([width, height, offsetTop, offsetLeft, scale]) ||
                    width <= 0 || height <= 0 || scale <= 0) {
                    return { status: STATUS.INVALID };
                }
                return { status: STATUS.MEASURED, width, height, offsetTop, offsetLeft, scale };
            });
        }

        function readScroll() {
            return attempt(() => {
                const { scrollX: x, scrollY: y } = window;
                if (x === undefined || y === undefined) return { status: STATUS.UNAVAILABLE };
                return allFinite([x, y]) ? { status: STATUS.MEASURED, x, y } : { status: STATUS.INVALID };
            });
        }

        function readDomVideoId(root) {
            return attempt(() => {
                const value = root.element?.getAttribute(DOM_VIDEO_ID_ATTRIBUTE);
                return value ? { status: STATUS.MEASURED, value } : { status: STATUS.UNAVAILABLE };
            });
        }

        // Identity of the objects a snapshot was measured from. Always re-read
        // from the live DOM so a replacement is noticed before observers run.
        function readIdentity() {
            return whichBox(identify);
        }
        function identify() {
            const root = attempt(locateRoot);
            const chat = attempt(() => locateIn(root.element, 'nativeChat'));
            const iframe = attempt(() => chat.element?.querySelector(SELECTORS.chatIframe[0]) ?? null);
            const iframeKey = iframe?.status === STATUS.ERROR ? STATUS.ERROR : iframe ? idOf(iframe) : 'none';
            const domVideoId = readDomVideoId(root);
            return {
                rootKey: root.element ? `node:${idOf(root.element)}` : root.status,
                frameKey: chat.element ? `node:${idOf(chat.element)}/iframe:${iframeKey}` : chat.status,
                // The page can reuse the same nodes for another video.
                domVideoKey: domVideoId.status === STATUS.MEASURED ? `id:${domVideoId.value}` : domVideoId.status
            };
        }

        // --- fullscreen: what a correction has to know ---

        // Which part of the page is fullscreen, never the element itself.
        function readFullscreen(player, video, chat) {
            const element = document.fullscreenElement;
            if (element === undefined) return { status: STATUS.UNAVAILABLE };
            const holds = (node) => Boolean(element && node && element.contains(node));
            const state = !element ? 'NONE'
                : element === document.documentElement ? 'DOCUMENT'
                    : element === video ? 'VIDEO'
                        : element === player ? 'PLAYER'
                            : holds(video) ? 'VIDEO_CONTAINER' : 'OTHER';
            return { status: STATUS.MEASURED, state, containsVideo: holds(video), containsChat: holds(chat) };
        }

        function readVideoStyle(video) {
            if (!video) return { status: STATUS.UNAVAILABLE };
            const style = window.getComputedStyle(video);
            const { clientWidth, clientHeight, offsetWidth, offsetHeight } = video;
            return {
                status: STATUS.MEASURED,
                intrinsicWidth: video.videoWidth,
                intrinsicHeight: video.videoHeight,
                clientWidth,
                clientHeight,
                // What the page itself has written, whatever is in effect.
                ...(readsTheatre && { written: readWrittenSize(video) }),
                objectFit: style.objectFit,
                objectPosition: style.objectPosition,
                // Used values in px for a positioned element.
                position: style.position,
                left: Number.parseFloat(style.left),
                top: Number.parseFloat(style.top),
                decorated: offsetWidth !== clientWidth || offsetHeight !== clientHeight ||
                    ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
                        .some((side) => Number.parseFloat(style[side]) > 0) ||
                    (style.objectViewBox ?? 'none') !== 'none',
                transformed: ['transform', 'rotate', 'scale'].some((name) => (style[name] ?? 'none') !== 'none')
            };
        }

        // What is on top where the boxes of the video and of a panel (chat) meet.
        function readTopmost(player, video, chat, name = 'CHAT') {
            if (!video || !chat) return { status: STATUS.UNAVAILABLE };
            const a = video.getBoundingClientRect();
            const b = chat.getBoundingClientRect();
            const left = Math.max(a.left, b.left);
            const top = Math.max(a.top, b.top);
            const right = Math.min(a.left + a.width, b.left + b.width);
            const bottom = Math.min(a.top + a.height, b.top + b.height);
            if (!(right > left && bottom > top)) return { status: STATUS.UNAVAILABLE };
            const element = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2)
                .find((candidate) => !isOwnOverlay(candidate));
            if (!element) return { status: STATUS.UNAVAILABLE }; // outside the viewport
            const owner = chat.contains(element) ? name
                : video.contains(element) || player?.contains(element) ? 'PLAYER' : 'OTHER';
            return { status: STATUS.MEASURED, owner };
        }

        // null outside fullscreen, where nothing needs it.
        function readStage(root, isNeeded) {
            if (!isNeeded) return null;
            const player = find(root, 'player');
            const video = find(root, 'video');
            const chat = find(root, 'nativeChat');
            return {
                // Outer box only; the chat document is never inspected.
                chatIframe: {
                    rect: null, ...attempt(() => measure(locate(chat, SELECTORS.chatIframe)))
                },
                // false: visibility or opacity hides it although it has a box.
                chatVisible: attempt(() => ({ status: STATUS.MEASURED, value: isShown(chat) })),
                video: attempt(() => readVideoStyle(video)),
                topmost: attempt(() => readTopmost(player, video, chat)),
                ...(isReadingFullscreen() && {
                    playlist: attempt(() => readPlaylistStage(root)), info: attempt(() => readInfoStage(root))
                })
            };
        }

        const isReadingFullscreen = () => readsFullscreen && readFullscreenKind() !== 'NONE';
        // The parts of the normal page: the corrections in fullscreen need none of them, and
        // the others do not work there. They are most of what a reading costs.
        const isReadingPage = () => !['DOCUMENT', 'ELEMENT'].includes(readFullscreenKind());
        // gridButtons is only written to. It stays the same box while the page hides it.
        const locatePlayerBox = (root, name) => {
            return once(root, `box:${name}`, () => findPlayerBox(root, name));
        };
        const findPlayerBox = (root, name) => {
            const found = locate(find(root, 'player'), [PLAYER_BOXES[name]]);
            return name === 'gridButtons' && found.status === STATUS.NOT_RENDERED ? { ...found, status: STATUS.MEASURED } : found;
        };

        // Only when the chat is in it.
        function locateChatPanel(root) {
            return once(root, 'chatPanel', () => findChatPanel(root));
        }
        function findChatPanel(root) {
            const panel = locate(root, [CHAT_PANEL]);
            const chat = find(root, 'nativeChat');
            return panel.element && !(chat && panel.element.contains(chat)) ? { status: STATUS.MISSING, element: null, selector: null } : panel;
        }

        // Only when the playlist is in it.
        function locatePlaylistPanel(root) {
            return once(root, 'playlistPanel', () => {
                const panel = locate(root, [CHAT_PANEL]);
                const playlist = find(root, 'playlist');
                return panel.element && !(playlist && panel.element.contains(playlist))
                    ? { status: STATUS.MISSING, element: null, selector: null } : panel;
            });
        }

        // Any other panel of the page there: the description, what belongs to the video, the
        // transcript, comments. Only that something in the box has a size is asked for, not what
        // it is called. The box itself is what they all have in common.
        const locateInfoPanel = (root) => once(root, 'infoPanel', () => {
            const none = { status: STATUS.MISSING, element: null, selector: null };
            const panel = locate(root, [CHAT_PANEL]);
            if (panel.status !== STATUS.MEASURED) return panel;
            const others = ['nativeChat', 'playlist'].map((name) => find(root, name)).filter(Boolean);
            const isOpen = (box) => {
                if (!isRendered(box) || others.some((other) => box.contains(other))) return false;
                const { width, height } = box.getBoundingClientRect();
                return width > 0 && height > 0 && ![...box.querySelectorAll(PANEL_OF_ADS)].some(isRendered);
            };
            return [...panel.element.children].some(isOpen) ? panel : none;
        });
        function readInfoStage(root) {
            const { status, element } = locateInfoPanel(root);
            if (status !== STATUS.MEASURED) return { status: STATUS.UNAVAILABLE };
            return {
                status: STATUS.MEASURED, isVisible: isShown(element),
                topmost: attempt(() => readTopmost(find(root, 'player'), find(root, 'video'), element, 'INFO'))
            };
        }

        // What its box does not tell. The point is only asked for while it is in the panel.
        function readPlaylistStage(root) {
            const playlist = locatePlaylistPanel(root).status === STATUS.MEASURED ? locateIn(root, 'playlist') : null;
            if (playlist?.status !== STATUS.MEASURED) return { status: STATUS.UNAVAILABLE };
            return {
                status: STATUS.MEASURED, isVisible: isShown(playlist.element),
                isCollapsed: playlist.element.getAttribute('collapsed') !== null,
                topmost: attempt(() => readTopmost(find(root, 'player'), find(root, 'video'), playlist.element, 'PLAYLIST'))
            };
        }

        function readPlayerParts(root) {
            const player = find(root, 'player');
            if (!player) return { status: STATUS.UNAVAILABLE };
            const list = (box, selector) => (box ? [...box.querySelectorAll(selector)] : []).filter(isRendered)
                .slice(0, MAX_PLAYER_PARTS).map((part) => {
                    const { left, top, width, height } = part.getBoundingClientRect();
                    return { left, top, width, height };
                }).filter(({ width, height }) => width > 0 && height > 0);
            const left = locatePlayerBox(root, 'leftControls').element;
            // Its content, which is as wide as it needs also where the box around it is cut off.
            const time = [...(left?.querySelector(TIME_BOX)?.children ?? [])].filter(isRendered).map((part) => {
                const { left: from, width } = part.getBoundingClientRect();
                return { left: from, width: Math.max(width, part.scrollWidth || 0) }; // a block is cut off with its box
            });
            const start = Math.min(...time.map(({ left: from }) => from));
            return {
                status: STATUS.MEASURED, left: list(left, LEFT_PARTS), right: list(locatePlayerBox(root, 'rightControls').element, '.ytp-button'),
                time: time.length ? { left: start, width: Math.max(...time.map(({ left: from, width }) => from + width)) - start } : null, flexible: list(left, FLEXIBLE_PARTS), above: list(player, PARTS_ABOVE),
                isGridOpen: player.matches(GRID_OPEN),
                places: isSized(player) && FULLSCREEN_PLACES.find((name) => name === player.getAttribute('data-ynv-control-places')) || null, isAutoHidden: player.matches(AUTO_HIDDEN),
                isVolumeBeside: player.matches(VOLUME_BESIDE), isListInRow: (player.getAttribute('data-ynv-panel-buttons') ?? '').split(' ').includes('row')
            };
        }

        const isFinger = () => window.matchMedia?.(FINGER).matches === true;
        const isTouch = () => readsTouch && isFinger();

        // The arrangement has no effect without the size for a finger (control-places.css).
        const isSized = (player) => player.getAttribute('data-ynv-touch-controls') !== null;

        const boxOf = (element) => {
            const { left, top, width, height } = element.getBoundingClientRect();
            return { left, top, width, height };
        };
        // Only while they are placed: where they have come to lie.
        function readPlaces(player, bar, buttons) {
            const places = player.getAttribute('data-ynv-control-places');
            if (!places) return { places: null, isSized: isSized(player) };
            const seekBar = bar.querySelector(SEEK_BAR);
            return {
                places, isSized: isSized(player), seekBar: seekBar && boxOf(seekBar),
                parts: [...bar.querySelectorAll(PLACED_PARTS)].filter(isRendered).slice(0, MAX_PLAYER_PARTS).map((part) => ({
                    name: Object.keys(buttons).find((name) => buttons[name] === part) ?? null, ...boxOf(part)
                }))
            };
        }

        // Whether the page lets a finger move along its bar, whether that goes across the screen
        // now (seek-across.css), and at how many of two places it is there for a touch: in the
        // middle of the part beside the player, and at its end. While the page is replaced by a
        // picture of itself (a view transition, as when another video comes) only the document is
        // found at any place, and nothing can be told. isCovered: what is on both places, also
        // where the bar would go, is not of the watch page (a message of the browser or the page).
        // Besides that, what the page says of a live stream: its time has a class for one, and not
        // while it shows something else.
        function readSeek(root, player, bar) {
            const seekBar = bar.querySelector(SEEK_BAR);
            if (!seekBar) return null;
            const canBeAcross = BESIDE_PANEL.every((name) => root.getAttribute(name) !== null) &&
                isSized(player) && player.getAttribute('data-ynv-control-places') === 'fullscreen' && !player.matches(SET_ASIDE) &&
                window.matchMedia(LANDSCAPE).matches;
            const isAcross = canBeAcross && root.getAttribute(ACROSS_MARKER) !== null;
            const seek = {
                isSeekable: seekBar.getAttribute('aria-disabled') !== 'true', isAcross,
                isLive: Boolean(bar.querySelector(TIME_DISPLAY)?.matches(LIVE)), isStarted: !player.matches(NOT_STARTED),
                isUnseen: root.getAttribute(LIVE_BAR_MARKER) === null ? null : window.getComputedStyle(seekBar).visibility === 'hidden'
            };
            if (!canBeAcross || (isAcross && (player.matches(AUTO_HIDDEN) || player.matches(MENU_SHOWN)))) return { ...seek, reached: null, isCovered: null };
            const { left, top, width, height } = boxOf(seekBar);
            const frame = boxOf(player);
            const end = left + width;
            const y = isAcross ? top + height / 2 : frame.top + frame.height - ACROSS_CENTRE_PX;
            const found = [(frame.left + frame.width + end) / 2, end - 2]
                .map((x) => document.elementsFromPoint(x, y).find((candidate) => !isOwnOverlay(candidate)) ?? null);
            if (found.includes(document.documentElement)) return { ...seek, reached: null, isCovered: null };
            return {
                ...seek, reached: isAcross ? found.filter((topmost) => topmost && seekBar.contains(topmost)).length : null,
                isCovered: found.every((topmost) => topmost && !root.contains(topmost))
            };
        }

        // What the page does in its player that a finger on the picture could be for.
        // Its .ytp-drag on the seek bar is no sign of that: it stays when the strip of pictures has been
        // opened, and after it is closed. It is asked for with one finger down only, and that one is
        // known by where it came down: on the bar it is on a control, and never on the picture.
        function findBusy(player) {
            if (player.matches(SEEKING)) return 'seeking';
            if (player.matches(SET_ASIDE) || player.matches(GRID_OPEN)) return 'page-shows-something-else';
            const settings = player.querySelector(TOUCH_BUTTONS.settings);
            return player.matches(MENU_SHOWN) || settings?.getAttribute(MENU_OPEN) === 'true' ? 'menu-open' : null;
        }

        // The same at the end of a touch: which player it is now, and what goes on in it.
        function describeSwipeEnd() {
            const player = resolve('player');
            return { player: player?.nodeId ?? null, block: player && findBusy(player.element) };
        }

        // Whether a finger that comes down here is on the picture itself, with nothing of the page
        // or of another extension that it could be for. Asked once for a touch, never while it moves.
        function describeSwipeStart({ target }) {
            const root = locateRoot().element;
            const player = root && find(root, 'player');
            if (!player || !player.contains(target)) return { block: 'outside-player' };
            if (!player.matches(KNOWN_LOOK)) return { block: 'unknown-look' };
            const busy = findBusy(player);
            if (busy) return { block: busy };
            for (let node = target; node !== player; node = node.parentNode) {
                if (node.matches(NO_SWIPE)) return { block: 'on-control' };
                if (node.parentNode === player && !PAGE_PART.test(`${node.id ?? ''} ${node.getAttribute('class') ?? ''}`)) return { block: 'not-of-the-page' };
                if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(window.getComputedStyle(node).overflowY)) return { block: 'on-list' };
            }
            return { block: null, player: idOf(player) };
        }

        // The buttons that open the chat and the playlist, in fullscreen only.
        const locatePlaylistButton = (root) => once(root, 'playlistButton', () => locate(find(root, 'player'), [PLAYLIST_BUTTON]));
        function readPanelToggles(root) {
            const toggles = [...(find(root, 'player')?.querySelectorAll(`${QUICK_ACTIONS} ${PANEL_TOGGLES}`) ?? [])];
            const button = toggles.at(-1)?.querySelector('button') ?? null;
            return {
                status: STATUS.MEASURED, count: toggles.length, pressed: button?.getAttribute('aria-pressed') ?? null,
                last: button && isRendered(button) ? boxOf(button) : null
            };
        }

        function findItemKind(item) {
            const named = Object.keys(MENU_CLASSES).find((kind) => item.matches(MENU_CLASSES[kind]));
            if (named) return named;
            const pictures = [...item.querySelectorAll('.ytp-menuitem-icon path')].map((path) => path.getAttribute('d') ?? '');
            return Object.keys(MENU_PICTURES).find((kind) => pictures.some((picture) => picture.startsWith(MENU_PICTURES[kind]))) ?? null;
        }

        // Of a closed menu only that it is closed. Of its text nothing but whether it is cut off.
        function readMenu(player, button) {
            if (button.getAttribute(MENU_OPEN) !== 'true') return { isOpen: false };
            const menu = player.querySelector(MENU);
            if (!menu || !isRendered(menu)) return { isOpen: true, isKeyboard: player.matches(KEYBOARD), box: null, items: null };
            const panels = [...menu.querySelectorAll('.ytp-panel')];
            // Two while one level gives way to another. Only the first level has no header.
            const isFirst = panels.length === 1 && !panels[0].querySelector('.ytp-panel-header');
            if (isFirst) checkedMenu = describeMenu(player);
            return {
                isOpen: true, isKeyboard: player.matches(KEYBOARD), box: panels.length === 1 ? boxOf(menu) : null,
                ...(isFirst && { closing: readClosing(player, button) }),
                items: isFirst ? [...panels[0].querySelectorAll('.ytp-menuitem')].slice(0, MAX_MENU_ITEMS).map((item) => {
                    const label = item.querySelector('.ytp-menuitem-label');
                    return { kind: findItemKind(item), ...boxOf(item), isCut: Boolean(label) && label.scrollWidth > label.clientWidth + 1 };
                }) : null
            };
        }

        // The page hides its controls by making the box around them clear. That may not have ended yet.
        function isFaded(element, end) {
            for (let node = element; node?.nodeType === 1 && node !== end; node = node.parentNode) {
                if (Number.parseFloat(window.getComputedStyle(node).opacity) < 0.1) return true;
            }
            return false;
        }

        // Of the open menu: whether the button that closes it can be seen and touched. Whether a
        // touch beside the player would meet that button too, whose place to touch is as large as
        // the player meanwhile (settings-menu.css), or whether one of a control that is not the
        // page's own does. Such a control is known by where it is only.
        function readClosing(player, button) {
            const { left, top, width, height } = player.getBoundingClientRect();
            const listAt = (x, y) => document.elementsFromPoint(x, y).filter((candidate) => !isOwnOverlay(candidate));
            const isButton = (x, y) => {
                const [topmost] = listAt(x, y);
                return Boolean(topmost) && button.contains(topmost);
            };
            const others = [...player.children].filter((child) => !PAGE_PART.test(`${child.id ?? ''} ${child.getAttribute('class') ?? ''}`) && !isOwnOverlay(child))
                .flatMap((child) => [child, ...child.querySelectorAll(OTHER_CONTROLS)]).filter((control) => control.matches(OTHER_CONTROLS) && isRendered(control))
                .slice(0, MAX_PLAYER_PARTS);
            const isUnder = (control) => {
                const box = control.getBoundingClientRect();
                const [topmost, next] = listAt(box.left + box.width / 2, box.top + box.height / 2);
                return Boolean(topmost && next) && button.contains(topmost) && control.contains(next);
            };
            const middle = [left + width / 2, top + height / 2];
            const own = button.getBoundingClientRect();
            const centre = [own.left + own.width / 2, own.top + own.height / 2];
            const isOnScreen = centre.every((value, index) => value > 0 && value < [window.innerWidth, window.innerHeight][index]);
            return {
                isShown: isRendered(button) && isShown(button) !== false && !isFaded(button, player),
                isReached: isOnScreen ? isButton(...centre) : null, // scrolled away it tells nothing
                isOnOther: others.some(isUnder),
                isOutside: isButton(middle[0], top - 4) || isButton(middle[0], top + height + 4) ||
                    isButton(left - 4, middle[1]) || isButton(left + width + 4, middle[1])
            };
        }

        // It is looked at when it is opened, once for the same marks and number of items. When
        // these have changed while it was open, what had to wait for its end can begin.
        const describeMenu = (player) => [...MENU_MARKERS.map((name) => player.getAttribute(name)),
            player.querySelectorAll(`${MENU} .ytp-menuitem`).length].join('|');
        const describeMarks = (player) => MENU_MARKERS.map((name) => player.getAttribute(name)).join('|');
        let checkedMenu = null;
        let openedMarks = null;
        function isMenuNews(button) {
            let player = button;
            while (player?.nodeType === 1 && !player.matches(SELECTORS.player[0])) player = player.parentNode;
            if (player?.nodeType !== 1) return false;
            const marks = describeMarks(player);
            const isOpen = button.getAttribute(MENU_OPEN) === 'true';
            const isNews = isOpen ? describeMenu(player) !== checkedMenu : marks !== openedMarks;
            openedMarks = isOpen ? marks : null;
            return isNews;
        }

        // How many buttons would come when the rest is unfolded. The page takes the display of
        // one it does not offer; what its style sheet folds away has none of its own.
        function readUnfolded(player) {
            const isOffered = (button) => !/(?:^|;)\s*display:\s*none/.test(button.getAttribute('style') ?? '');
            const isTold = player.getAttribute(THEATRE_BUTTON_MARKER) !== null;
            const offered = [...player.querySelectorAll(UNFOLDED)].filter((button) => !button.matches(UNFOLDS) && isOffered(button) &&
                !(isTold && button.matches(THEATRE_BUTTON)));
            return { unfolds: offered.length, isAutoplayAlone: offered.length === 1 && offered[0].matches(AUTOPLAY_BUTTON) };
        }

        function readTouchControls(root) {
            if (!isTouch()) return { status: STATUS.MEASURED, isTouch: false };
            const player = find(root, 'player');
            if (!player) return { status: STATUS.UNAVAILABLE };
            const bar = locatePlayerBox(root, 'controlBar').element;
            const buttons = Object.fromEntries(Object.entries(TOUCH_BUTTONS)
                .map(([name, selector]) => [name, bar?.querySelector(selector) ?? null]));
            // Without the one for the settings there is no menu; the others are as before.
            const missing = Object.keys(buttons).filter((name) => !buttons[name] && name !== 'settings');
            if (missing.length) return { status: STATUS.MISSING, missing };
            const { width, height } = buttons.play.getBoundingClientRect();
            return {
                status: STATUS.MEASURED, isTouch: true, ...readPlaces(player, bar, buttons), isKnown: player.matches(KNOWN_LOOK), isFolded: player.matches(FOLDED), isVolumeBeside: player.matches(VOLUME_BESIDE),
                isSetAside: player.matches(SET_ASIDE), play: { width, height }, isNarrowed: (bar.querySelector(PLAYER_BOXES.controlRow)?.getAttribute('data-ynv-fullscreen-controls') ?? '').includes('narrow'), ...readUnfolded(player),
                isFullscreenShown: isRendered(buttons.fullscreen), ...(readFullscreenKind() !== 'NONE' && { seek: readSeek(root, player, bar) }), menu: buttons.settings && readMenu(player, buttons.settings)
            };
        }

        // The page writes the size of the picture on the video itself.
        function readWrittenSize(video) {
            const text = video.getAttribute('style') ?? '';
            const read = (name) => Number.parseFloat(new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)px`).exec(text)?.[1]);
            return { width: read('width'), height: read('height') };
        }

        // Whether the page's own drag of the player is going on, or has been left behind. Without
        // its class nothing more is asked for.
        function readDrag(root) {
            if (!root) return { status: STATUS.UNAVAILABLE };
            const reading = { status: STATUS.MEASURED, isTouch: isFinger(), isLeft: false, isShifted: false, isMoving: false };
            if (!reading.isTouch || !root.matches(DRAGGED)) return reading;
            const { transform } = window.getComputedStyle(root);
            const isMoving = readFullscreenKind() === 'NONE' && (root.getAnimations?.() ?? []).some(({ playState }) => playState === 'running');
            return { ...reading, isLeft: true, isShifted: Boolean(transform) && transform !== 'none', isMoving };
        }

        // Whether the end of a touch on the normal page can have changed something for that: a drag
        // is left without the mark, or the mark without a drag. In fullscreen the mark just stays.
        function isDragNews() {
            if (!isFinger() || readFullscreenKind() !== 'NONE') return false;
            const root = attempt(locateRoot).element;
            return Boolean(root) && root.matches(DRAGGED) !== (root.getAttribute(DRAG_MARKER) !== null);
        }

        // Only what says how the page is arranged: nothing of it needs a layout.
        function readTheatre(root) {
            if (!root) return { status: STATUS.UNAVAILABLE };
            if (!isFinger()) return { status: STATUS.MEASURED, isTouch: false, isMarked: false }; // the rest is not asked for
            const has = (name) => root.getAttribute(name) !== null;
            const panelWidth = Number.parseFloat(window.getComputedStyle(root).getPropertyValue?.(PANEL_WIDTH));
            const { width, height } = window.screen ?? {};
            return {
                status: STATUS.MEASURED, isTouch: true, isMarked: has(THEATRE_MARKER), isPanelBelow: has(BELOW_MARKER),
                ...Object.fromEntries(Object.entries(ARRANGEMENT).map(([name, attribute]) => [name, has(attribute)])),
                panelWidth: panelWidth > 0 ? panelWidth : null,
                isScreenPortrait: allFinite([width, height]) ? width < height : null, screenWidth: width ?? null, screenHeight: height ?? null
            };
        }

        // Chat and playlist of a single column, where both are in the same box of the page. Only
        // then their order can be changed by style.
        function readPageOrder(root) {
            if (!root) return { status: STATUS.UNAVAILABLE };
            if (!isFinger()) return { status: STATUS.MEASURED, isTouch: false };
            const [chat, playlist] = ['nativeChat', 'playlist'].map((name) => find(root, name));
            const box = playlist?.parentNode;
            const block = box?.nodeType === 1 && box.matches(BELOW) && chat ? childOnPath(box, chat) : null;
            if (!block?.matches(CHAT_BLOCK)) return { status: STATUS.MEASURED, isTouch: true, isTogether: false };
            return {
                status: STATUS.MEASURED, isTouch: true, isTogether: true, isMarked: root.getAttribute(ORDER_MARKER) !== null,
                hasFocus: readFocusedFrame(chat) !== null, box: boxOf(box),
                chat: isRendered(block) ? boxOf(block) : null, playlist: isRendered(playlist) ? boxOf(playlist) : null
            };
        }

        // --- watch column: what a correction of its width has to know ---

        const px = (style, names) => names.map((name) => Number.parseFloat(style[name]));

        // Widths of borders and padding, left and right.
        const readFrame = (style) =>
            px(style, ['borderLeftWidth', 'paddingLeft', 'paddingRight', 'borderRightWidth']);

        // Lists with arrows are moved by a transform instead of being scrolled.
        const readShift = ({ transform }) => {
            const [, kind, values] = /^matrix(3d)?\((.*)\)$/.exec(transform ?? '') ?? [];
            return values ? Number.parseFloat(values.split(',')[kind ? 12 : 4]) || 0 : 0;
        };

        // Which controls of the details can be reached: their middle is inside the
        // page and inside every box that cuts off its content. Ids of nodes only;
        // nothing is read from the controls or operated.
        function readControls(column, details) {
            // places: of all of them, in page coordinates: the middle, the edges that
            // cut it off, and how far the boxes around it are scrolled.
            const controls = { reachable: [], unreachable: [], places: {}, ...(trace && { boxes: {} }) };
            const view = {
                left: -window.scrollX, right: document.documentElement.clientWidth - window.scrollX,
                leftBy: null, rightBy: null, // the box that sets the limit; null is the page
                scroll: 0
            };
            const limits = new Map([[column.parentNode, view]]);
            const limitOf = (box) => {
                if (!box) return view;
                if (!limits.has(box)) {
                    const outer = limitOf(box.parentNode);
                    const { left, width } = box.getBoundingClientRect();
                    const style = window.getComputedStyle(box);
                    const scroll = outer.scroll + (box.scrollLeft || 0) - readShift(style);
                    limits.set(box, ['hidden', 'clip'].includes(style.overflowX) ? {
                        scroll, left: Math.max(outer.left, left), right: Math.min(outer.right, left + width),
                        leftBy: left > outer.left ? box : outer.leftBy,
                        rightBy: left + width < outer.right ? box : outer.rightBy
                    } : { ...outer, scroll });
                }
                return limits.get(box);
            };
            const all = details ? [...details.querySelectorAll(CONTROLS)].filter(isRendered) : [];
            for (const control of all.slice(0, MAX_CONTROLS)) {
                const { left, width } = control.getBoundingClientRect();
                if (!(width > 0)) continue;
                const limit = limitOf(control.parentNode);
                const middle = left + width / 2;
                controls.places[idOf(control)] = {
                    middle: middle + window.scrollX, left: limit.left + window.scrollX, right: limit.right + window.scrollX,
                    scroll: limit.scroll
                };
                controls[middle > limit.left && middle < limit.right ? 'reachable' : 'unreachable'].push(idOf(control));
                if (!trace) continue;
                controls.boxes[idOf(control)] = diagnosis.describeControlBox(control, { left, width, limit });
            }
            return controls;
        }

        const locateInfoRow = (root) => once(root, 'infoRow', () => locate(find(root, 'details'), [INFO_ROW]));

        // The links of that line: how far they and the room for the line reach to the
        // right, in the coordinates of a rect, and whether any part is cut off. In
        // both directions, since a second line needs more height.
        function readInfoRow(root) {
            const { status, element: row } = locateInfoRow(root);
            if (status !== STATUS.MEASURED) return { status };
            const box = locate(row, [INFO_BOX]).element;
            if (!box) return { status: STATUS.UNAVAILABLE };
            const details = find(root, 'details');
            const page = document.documentElement.clientWidth - window.scrollX;
            const links = [...row.querySelectorAll('a')].filter(isRendered).slice(0, MAX_CONTROLS).map((link) => {
                const { left, top, width, height } = link.getBoundingClientRect();
                let limit = page;
                let isCut = left < -window.scrollX - 1;
                let isWithin = true; // in a box that is only as wide as what is in it
                for (let around = link.parentNode; around; around = around.parentNode) {
                    const { overflowX, overflowY } = window.getComputedStyle(around);
                    const edge = around.getBoundingClientRect();
                    if (around === box) isWithin = false;
                    if (['hidden', 'clip'].includes(overflowX)) {
                        if (!isWithin) limit = Math.min(limit, edge.left + edge.width);
                        isCut ||= left < edge.left - 1 || left + width > edge.left + edge.width + 1;
                    }
                    if (['hidden', 'clip'].includes(overflowY)) {
                        isCut ||= top < edge.top - LINE_TOLERANCE_PX ||
                            top + height > edge.top + edge.height + LINE_TOLERANCE_PX;
                    }
                    if (around === details) break;
                }
                return { right: left + width, limit, isCut: isCut || left + width > limit + 1 };
            });
            return { status: STATUS.MEASURED, links };
        }

        function readColumn(root) {
            const { status, element } = locateColumn(root);
            if (status !== STATUS.MEASURED) return { status };
            const container = element.parentNode;
            const style = window.getComputedStyle(element);
            const own = element.getBoundingClientRect();
            const outer = container.getBoundingClientRect();
            const frame = readFrame(window.getComputedStyle(container));
            const margin = px(style, ['marginLeft', 'marginRight']);
            const inner = readFrame(style);
            const minWidth = /^[\d.]+px$/.test(style.minWidth) ? Number.parseFloat(style.minWidth) : null;
            if (!allFinite([...frame, ...margin, ...inner, own.width, outer.left, outer.width])) {
                return { status: STATUS.INVALID };
            }
            const isBeside = (sibling) => {
                if (sibling === element || !isRendered(sibling)) return false;
                const { top, width, height } = sibling.getBoundingClientRect();
                return width > 0 && height > 0 && top < own.top + own.height && top + height > own.top;
            };
            // Content that sticks out of a box widens the page only through boxes
            // that do not cut it off. A page from right to left grows the other way.
            const isPassingOn = () => {
                if (style.direction === 'rtl') return false;
                for (let box = element; box?.nodeType === 1; box = box.parentNode) {
                    if (window.getComputedStyle(box).overflowX !== 'visible') return false;
                    if (box === root) return true;
                }
                return false;
            };
            const { width: screenWidth, height: screenHeight } = window.screen ?? {};
            return {
                status: STATUS.MEASURED,
                // Content box of the container, in the coordinates of a rect.
                container: {
                    left: outer.left + frame[0] + frame[1],
                    width: outer.width - frame.reduce((sum, value) => sum + value, 0)
                },
                minWidth, // null: not a plain length
                margin,
                padding: [inner[1], inner[2]],
                border: inner[0] + inner[3], // both sides together
                isBorderBox: style.boxSizing === 'border-box',
                controls: readControls(element, find(root, 'details')),
                infoRow: attempt(() => readInfoRow(root)),
                isSingle: ![...container.children].some(isBeside),
                isScreenPortrait: allFinite([screenWidth, screenHeight]) ? screenWidth < screenHeight : null,
                screen: allFinite([screenWidth, screenHeight]) ? { width: screenWidth, height: screenHeight } : null,
                contentExcess: element.scrollWidth - element.clientWidth,
                // In the coordinates of a rect: how far the content reaches, which
                // the browser rounds, and where the room for it ends.
                contentRight: own.left + inner[0] + element.scrollWidth,
                innerRight: own.left + own.width - inner[3] - inner[2],
                passesOn: isPassingOn()
            };
        }

        // --- what is between the player and the chat ---

        const tallestSeen = new Map(); // width -> tallest visible height
        const unanchored = new WeakSet(); // watch roots that scroll anchoring is off for
        let stackNodes = null; // { player, chat, stack, block } of the last reading

        // Visible height without a keyboard, as far as it has been seen in this
        // width. A pinch zoom changes the width too, so it has an entry of its own.
        function readTallest() {
            const viewport = window.visualViewport;
            if (!viewport || !allFinite([viewport.width, viewport.height])) return null;
            const { clientWidth } = document.documentElement;
            const key = `${clientWidth}|${Math.round(Math.min(viewport.width, clientWidth))}`;
            // A page that is wider than the screen is shown smaller.
            const height = viewport.height * Math.min(1, clientWidth / viewport.width);
            const tallest = Math.max(tallestSeen.get(key) ?? 0, height);
            tallestSeen.delete(key); // the latest one goes last
            tallestSeen.set(key, tallest);
            if (tallestSeen.size > MAX_VIEWPORTS) tallestSeen.delete(tallestSeen.keys().next().value);
            return tallest;
        }

        const childOnPath = (ancestor, node) => [...ancestor.children].find((child) => child.contains(node)) ?? null;

        // The box holds something, or might. Only that is asked: text is tested
        // for being blank and never kept.
        function isContent(element, style) {
            const nodes = [...(element.childNodes ?? element.children)];
            if (!nodes.some(({ nodeType }) => nodeType === 1)) return true; // also an empty one: it may draw itself
            if (nodes.some(({ nodeType, data }) => nodeType === 3 && /\S/.test(data))) return true;
            if (element.shadowRoot) return true;
            return isPainted(style);
        }

        const isPainted = (styles) => {
            const { backgroundColor = '', backgroundImage = 'none', borderTopWidth, borderBottomWidth } = styles;
            const isTransparent = ['', 'transparent'].includes(backgroundColor) ||
                /^rgba\(.*,\s*0\)$/.test(backgroundColor);
            return !isTransparent || !['', 'none'].includes(backgroundImage) ||
                [borderTopWidth, borderBottomWidth].some((width) => Number.parseFloat(width) > 0);
        };

        // Boxes with content between two heights, below one ancestor of both the
        // player and the chat. Boxes around either of them are looked into; one
        // around the player that is painted counts, because it could cover the chat.
        function findBetween(ancestor, player, chat, top, end) {
            const found = [];
            let visited = 0;
            const visit = (element) => {
                visited += 1;
                if (visited > MAX_BETWEEN || element === player || element === chat || isOwnOverlay(element)) return;
                const style = window.getComputedStyle(element);
                if (!isRendered(element)) {
                    if (style.display === 'contents') [...element.children].forEach(visit);
                    return;
                }
                if (style.position === 'fixed' || isShown(element) === false) return;
                const { top: from, width, height } = element.getBoundingClientRect();
                const box = { element, top: from, bottom: from + height };
                const isWithin = box.bottom > top + 0.5 && box.top < end - 0.5;
                const isEmpty = !(width > 0 && height > 0);
                if (element.contains(chat) || isEmpty) {
                    [...element.children].forEach(visit);
                    return;
                }
                if (!isWithin) return;
                if (element.contains(player)) {
                    if (isPainted(style)) found.push(box);
                    [...element.children].forEach(visit);
                } else if (isContent(element, style)) found.push(box);
                else [...element.children].forEach(visit);
            };
            [...ancestor.children].forEach(visit);
            return { found, truncated: visited > MAX_BETWEEN };
        }

        // Which box can be moved up to close the space below the player (stack),
        // and which one to close the space between the chat and what is above it
        // (block). Never a box that does not contain the chat.
        function readChatStack(root) {
            const tallest = readTallest();
            const player = find(root, 'player');
            const chat = find(root, 'nativeChat');
            if (!player || !chat || !isRendered(player) || !isRendered(chat)) return { status: STATUS.UNAVAILABLE };
            let ancestor = chat.parentNode;
            while (ancestor && !ancestor.contains(player)) ancestor = ancestor.parentNode;
            const stack = ancestor && childOnPath(ancestor, chat);
            if (!stack || stack.contains(player)) return { status: STATUS.UNAVAILABLE };

            const box = player.getBoundingClientRect();
            const own = chat.getBoundingClientRect();
            const playerBottom = box.top + box.height;
            const { found, truncated } = findBetween(ancestor, player, chat, playerBottom, own.top);
            const inside = found.filter(({ element }) => stack.contains(element));
            const outside = found.filter(({ element }) => !stack.contains(element));
            const floor = Math.max(playerBottom, ...outside.map(({ bottom }) => bottom));
            const firstTop = Math.min(own.top, ...inside.map(({ top }) => top));
            const last = inside.reduce((a, b) => (a && a.bottom >= b.bottom ? a : b), null);
            // Something beside the chat, or boxes in an order this does not know.
            const isClear = !truncated && found.every(({ bottom }) => bottom <= own.top + 1) && floor <= firstTop + 1;

            let block = chat;
            if (last) {
                let shared = chat.parentNode;
                while (!shared.contains(last.element)) shared = shared.parentNode;
                block = childOnPath(shared, chat);
            }
            const playerBlock = childOnPath(ancestor, player);
            stackNodes = { player, chat, stack, block, playerBlock };
            const describe = (element, gap) => {
                const margin = Number.parseFloat(window.getComputedStyle(element).marginTop);
                return { nodeId: idOf(element), margin: Number.isFinite(margin) ? margin : null, gap };
            };
            const bottoms = [...chat.children].filter(isRendered)
                .map((child) => child.getBoundingClientRect()).map(({ top, height }) => top + height);
            const { width: screenWidth, height: screenHeight } = window.screen ?? {};
            return {
                status: STATUS.MEASURED,
                stack: describe(stack, firstTop - floor),
                // Without anything above it, the first one closes all of the space.
                block: last ? describe(block, own.top - last.bottom) : { nodeId: null, margin: null, gap: null },
                isClear,
                playerBlock: describePlayerBlock(playerBlock, floor, outside),
                ...readHold(root),
                // Space above something that is not in a box of the chat stays.
                remaining: outside.length ? Math.max(0, Math.min(...outside.map(({ top }) => top)) - playerBottom) : 0,
                contentBottom: Math.max(own.top, ...bottoms),
                bottomInset: readBottomInset(own),
                focusedFrame: readFocusedFrame(chat),
                isChatCovered: isCoveredWithin(ancestor, chat, own),
                isScreenPortrait: allFinite([screenWidth, screenHeight]) ? screenWidth < screenHeight : null,
                tallest
            };
        }

        // The box around the player that a correction may show smaller. Its layout
        // height does not change with that, only its rect. reach: how far down it is
        // taken, unscaled. isAlone: nothing outside of it is above the chat's boxes.
        function describePlayerBlock(block, floor, outside) {
            const { top, height } = block.getBoundingClientRect();
            const full = block.offsetHeight;
            if (!(height > 0 && full > 0)) return null;
            // Rounding of the layout height is not a scale.
            const scale = Math.abs(height - full) <= 1 ? 1 : height / full;
            return {
                nodeId: idOf(block), top, scale, reach: (floor - top) / scale,
                isAlone: outside.every(({ element }) => block.contains(element))
            };
        }

        // Whether the watch page can be held in place by a scroll-linked animation,
        // and how far it is moved down by that now.
        function readHold(root) {
            const isOurs = root.getAttribute(HOLD_MARKER) !== null;
            const style = window.getComputedStyle(root);
            const { translate = 'none', animationName = 'none' } = style;
            const [, y = '0'] = isOurs ? translate.split(' ') : [];
            const isSupported = Boolean(window.CSS?.supports?.('animation-timeline: scroll()') &&
                window.CSS.supports('animation-range: 0px 1px') && canReturn(root, style));
            return {
                shift: Number.parseFloat(y) || 0,
                canHold: isSupported && (isOurs || (animationName === 'none' && translate === 'none'))
            };
        }

        // Whether the browser would keep the page in place when a box at its top goes:
        // nobody has turned that off, and the place for the box is free. Whether it
        // really does is checked when it happens.
        function canReturn(root, style) {
            const { display = 'block' } = style;
            if (!window.CSS.supports('overflow-anchor: auto') || !['block', 'flow-root'].includes(display)) return false;
            const { content = 'none' } = window.getComputedStyle(root, '::before');
            if (!['none', 'normal'].includes(content)) return false;
            // Its own value cannot be read while ours is in effect.
            if (root.getAttribute(FOLLOW_MARKER) === null) {
                if (style.overflowAnchor === 'none') unanchored.add(root);
                else unanchored.delete(root);
            }
            if (unanchored.has(root)) return false;
            for (let node = root.parentNode; node?.nodeType === 1; node = node.parentNode) {
                if (window.getComputedStyle(node).overflowAnchor === 'none') return false;
            }
            return true;
        }

        // Where the page is scrolled to, and where the player and the chat are seen.
        // Throws when one of them is gone. Makes the browser lay out the page.
        function readPositions() {
            const root = locateRoot().element;
            const [player, chat] = ['player', 'nativeChat'].map((name) => find(root, name).getBoundingClientRect());
            return { tops: [player.top, chat.top, chat.top + chat.height], scrollY: window.scrollY };
        }

        // The frame of this chat, if it has the focus. Only the frame element is
        // compared; what has the focus inside of it is not read.
        function readFocusedFrame(chat) {
            const iframe = find(chat, 'chatIframe');
            return iframe && document.activeElement === iframe ? idOf(iframe) : null;
        }

        // How much of the visible bottom a fixed bar of the page takes, which spans
        // the page. A dialog or its backdrop reaches further up and does not count.
        function readBottomInset({ left, width }) {
            const { offsetTop = 0, height = window.innerHeight } = window.visualViewport ?? {};
            const visibleBottom = offsetTop + height;
            let node = document.elementsFromPoint(left + width / 2, visibleBottom - 2)
                .find((candidate) => !isOwnOverlay(candidate)) ?? null;
            while (node?.nodeType === 1 && window.getComputedStyle(node).position !== 'fixed') node = node.parentNode;
            if (node?.nodeType !== 1) return 0;
            const box = node.getBoundingClientRect();
            const isBar = box.width >= document.documentElement.clientWidth * 0.9 &&
                box.top > offsetTop + height / 2 && box.top + box.height >= visibleBottom - 2;
            return isBar ? visibleBottom - box.top : 0;
        }

        // Whether another part of the watch page lies on top of the chat. The
        // header or a dialog, which are elsewhere, do not count.
        function isCoveredWithin(ancestor, chat, { left, top, width, height }) {
            return [top + Math.min(8, height / 2), top + height / 2].some((y) => {
                const topmost = document.elementsFromPoint(left + width / 2, y)
                    .find((candidate) => !isOwnOverlay(candidate));
                return Boolean(topmost) && ancestor.contains(topmost) && !chat.contains(topmost) &&
                    !topmost.contains(chat);
            });
        }

        // The boxes of the last reading, as long as they still belong together.
        function resolveStack(root, name) {
            const { player, chat, stack, block, playerBlock } = stackNodes ?? {};
            const isValid = Boolean(root && stack) && root.contains(stack) &&
                find(root, 'player') === player && find(root, 'nativeChat') === chat &&
                stack.contains(block) && block.contains(chat) &&
                !stack.contains(player) && playerBlock.parentNode === stack.parentNode && playerBlock.contains(player);
            return isValid ? { status: STATUS.MEASURED, element: { chatStack: stack, chatBlock: block, playerBlock }[name] }
                : { status: STATUS.MISSING, element: null };
        }

        // --- the details and the closed chat, for how they look and are operated ---

        function locatePart(root, name) {
            return once(root, `part:${name}`, () => findPart(root, name));
        }
        function findPart(root, name) {
            const scope = find(root, name === 'chatToggle' ? 'nativeChat' : 'details');
            const accepts = (element) => isShown(element) !== false;
            if (name === 'descriptionToggle') {
                return locate(scope?.querySelector(PARTS.description) ?? scope, [PARTS[name]], accepts);
            }
            if (name === 'chatEntry' || name === 'entryToggle') {
                const box = locate(scope, [ENTRY_BOX], accepts);
                const entry = box.element && box.status === STATUS.MEASURED ? locate(box.element, [PARTS.chatEntry], accepts) : box;
                if (name === 'chatEntry' || entry.status !== STATUS.MEASURED) return entry;
                if (isControl(entry.element)) return { ...entry, selector: PARTS[name] };
                return locate(entry.element, [PARTS[name]], (element) => accepts(element) && isControl(element) &&
                    isOutermost(element, entry.element));
            }
            if (name !== 'chatToggle') return locate(scope, [PARTS[name]], accepts);
            const box = scope?.querySelector(CHAT_TOGGLE_BOX) ?? scope;
            return locate(box, [PARTS[name]], (element) => accepts(element) && isOutermost(element, box));
        }

        const isControl = (element) => element.matches(PARTS.chatToggle) || element.getAttribute('role') === 'button';
        const isDisabled = (element) => Boolean(element.disabled) || element.getAttribute('aria-disabled') === 'true';

        // A button inside of a link is one control.
        function isOutermost(control, scope) {
            for (let box = control.parentNode; box && box !== scope; box = box.parentNode) {
                if (isControl(box)) return false;
            }
            return true;
        }

        // The page's own controls within a box, without those inside of another one.
        const listControls = (box) => [...box.querySelectorAll('*')].filter((element) => isControl(element) &&
            isRendered(element) && isShown(element) !== false && isOutermost(element, box));

        const isClipping = (value) => ['hidden', 'clip', 'auto', 'scroll'].includes(value);

        // Whether a box has more content than room, and cuts it off.
        function readFit(box) {
            if (!box.clientWidth || !box.clientHeight) return { fit: 'EMPTY', line: 0 }; // or inline
            const style = window.getComputedStyle(box);
            const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2 || 0;
            // Letters that are higher than their line are not another line.
            const isMore = box.scrollHeight - box.clientHeight > Math.max(2, line * 0.4);
            // A link that is made wider than its text, and pulled back by its margin,
            // hides nothing.
            const last = [...box.children].at(-1);
            const pulled = last ? Math.max(0, -Number.parseFloat(window.getComputedStyle(last).marginRight) || 0) : 0;
            const isWider = box.scrollWidth - box.clientWidth > 1 + Math.ceil(pulled);
            const isCut = (isMore && isClipping(style.overflowY)) || (isWider && isClipping(style.overflowX));
            return { fit: isCut ? 'CUT' : isMore || isWider ? 'SPILLING' : 'FITS', line };
        }

        // The row with the name of the channel and its buttons: whether one of the names
        // is cut off, and how much of the line is used before them. No text is read.
        function readChannel(root) {
            const { status, element: row } = locatePart(root, 'channel');
            if (status !== STATUS.MEASURED) return { status };
            const names = row.querySelector(CHANNEL_NAMES);
            const box = names?.parentNode;
            const isKnown = Boolean(names) && box.localName === CHANNEL_BOX && box.parentNode === row &&
                window.getComputedStyle(row).display === 'flex' && isRendered(names);
            if (!isKnown) return { status, isKnown, isCut: false, lead: 0 };
            const own = names.getBoundingClientRect();
            const boxes = [names, ...names.querySelectorAll('*')].filter((inner) => isRendered(inner) && isShown(inner) !== false);
            return {
                status, isKnown,
                // Without any width there is nothing to compare.
                isCut: own.width < 1 || boxes.slice(0, MAX_NAME_BOXES).some((inner) => readFit(inner).fit === 'CUT'),
                lead: Math.max(0, own.left - row.getBoundingClientRect().left)
            };
        }

        // Whether text of the title is cut off by its own boxes, by one around it, or
        // sticks out. Only sizes are compared; the text is not read.
        function readTitle(root) {
            const { status, element: title } = locatePart(root, 'title');
            if (status !== STATUS.MEASURED) return { status };
            const details = find(root, 'details');
            const reading = { status, isCut: false, isCutAround: false, isSpilling: false, lines: null };
            for (const box of [title, ...title.querySelectorAll('*')].slice(0, MAX_TITLE_BOXES)) {
                const { fit, line } = readFit(box);
                if (fit === 'CUT') reading.isCut = true;
                if (fit === 'SPILLING') reading.isSpilling = true;
                if (box === title && line) reading.lines = Math.round(box.clientHeight / line);
            }
            const own = title.getBoundingClientRect();
            for (let box = title.parentNode; box && box !== details.parentNode; box = box.parentNode) {
                if (isCutBy(box, own)) reading.isCutAround = true;
            }
            return reading;
        }

        // Whether a box cuts off a part of the given rect.
        function isCutBy(box, { left, top, width, height }) {
            const { overflowX, overflowY } = window.getComputedStyle(box);
            const outer = box.getBoundingClientRect();
            return (isClipping(overflowX) && (left < outer.left - 1 || left + width > outer.left + outer.width + 1)) ||
                (isClipping(overflowY) && (top < outer.top - 1 || top + height > outer.top + outer.height + 1));
        }

        const flatten = (element) => (isRendered(element) ? [element]
            : window.getComputedStyle(element).display === 'contents' ? [...element.children].flatMap(flatten) : []);

        // Free space between an element and what comes before (-1) or after it (1).
        function readGap(element, end, direction) {
            const own = element.getBoundingClientRect();
            for (let node = element; node && node !== end; node = node.parentNode) {
                const siblings = [...node.parentNode.children];
                const at = siblings.indexOf(node);
                const others = direction < 0 ? siblings.slice(0, at).reverse() : siblings.slice(at + 1);
                const gaps = others.flatMap(flatten)
                    .filter((other) => window.getComputedStyle(other).position !== 'fixed' && !isOwnOverlay(other))
                    .map((other) => other.getBoundingClientRect())
                    .filter(({ width, height }) => width > 0 && height > 0)
                    .map(({ top, height }) => (direction < 0 ? own.top - top - height : top - own.top - own.height));
                if (gaps.length) return Math.max(0, Math.min(...gaps));
            }
            return NO_NEIGHBOUR;
        }

        function readFace(element) {
            const style = window.getComputedStyle(element);
            return {
                isPainted: isPainted(style),
                hasShadow: !['', 'none', undefined].includes(style.boxShadow),
                radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
                border: Number.parseFloat(style.borderTopWidth) || 0
            };
        }

        // The background of an element, and what is painted around it: the nearest
        // first, up to the first colour that covers all others.
        function readGround(element) {
            const { backgroundColor: fill = '', color: text = '' } = window.getComputedStyle(element);
            const behind = [];
            for (let box = element.parentNode; box?.nodeType === 1 && behind.length < MAX_LAYERS; box = box.parentNode) {
                const style = window.getComputedStyle(box);
                if (isPainted(style)) behind.push(style.backgroundColor);
                if (/^rgb\(/.test(style.backgroundColor ?? '')) break;
            }
            return { fill, behind, text };
        }

        // The room around the details, within the page, that nothing else uses.
        function readDetailsBox(root) {
            const details = find(root, 'details');
            const column = locateColumn(root).element;
            if (!details || !column || !isRendered(details)) return { status: STATUS.UNAVAILABLE };
            const { left, width } = details.getBoundingClientRect();
            const pageLeft = left + window.scrollX;
            const style = window.getComputedStyle(details);
            const { content = 'none', boxShadow = 'none' } = window.getComputedStyle(details, '::before');
            return {
                status: STATUS.MEASURED,
                ...readFace(details), ...readGround(details),
                isStatic: style.position === 'static',
                hasPseudo: !['none', 'normal'].includes(content),
                hasPseudoShadow: !['none', 'normal'].includes(content) && !['', 'none'].includes(boxShadow),
                room: {
                    left: pageLeft, right: document.documentElement.clientWidth - pageLeft - width,
                    top: readGap(details, column.parentNode, -1), bottom: readGap(details, column.parentNode, 1)
                },
                // How far content sticks out to the right.
                excess: style.overflowX === 'visible'
                    ? Math.max(0, details.scrollWidth - details.clientWidth) : 0
            };
        }

        function readDescription(root) {
            const { status, element } = locatePart(root, 'description');
            return status === STATUS.MEASURED
                ? { status, ...readFace(element), ...readGround(element), inset: readInset(element) } : { status };
        }

        // What two walks through the same description ask of every box and text in it.
        const lookAt = (box) => once(box, 'look', () => {
            if (!isRendered(box) || isShown(box) === false) return { isSeen: false };
            const { overflowX, overflowY } = window.getComputedStyle(box);
            const { left, top, width, height } = box.getBoundingClientRect();
            return {
                isSeen: true, clipsX: isClipping(overflowX), clipsY: isClipping(overflowY),
                edges: [left, top, left + width, top + height], nodes: [...(box.childNodes ?? [])]
            };
        });
        const listRectsOf = (text) => once(text, 'rects', () => {
            const range = document.createRange();
            range.selectNodeContents(text);
            return [...range.getClientRects()];
        });

        // From the edge of a box to the text, picture or button in it that is nearest,
        // as far as it is not cut off. Null without any, and on a screen that is held
        // upright, where nothing asks for it.
        function readInset(element) {
            const { width, height } = window.screen ?? {};
            if (!(width > height)) return null;
            const own = element.getBoundingClientRect();
            const toEdges = ({ left, top, width: w, height: h }) => [left, top, left + w, top + h];
            const cut = (edges, limits) => edges.map((edge, index) => Math[index < 2 ? 'max' : 'min'](edge, limits[index]));
            const seen = [];
            let left = MAX_TEXTS;
            const visit = (box, limits) => {
                if (left <= 0) return;
                const { isSeen, clipsX: x, clipsY: y, edges, nodes } = lookAt(box);
                if (!isSeen) return;
                const inner = cut(edges.map((edge, index) => ((index % 2 ? y : x) ? edge : limits[index])), limits);
                if (box !== element && (isControl(box) || box.matches('img, svg'))) seen.push(cut(edges, limits));
                for (const node of nodes) {
                    if (node.nodeType === 1) visit(node, inner);
                    if (node.nodeType !== 3 || !/\S/.test(node.data)) continue;
                    left -= 1;
                    seen.push(...listRectsOf(node).map((rect) => cut(toEdges(rect), inner)));
                }
            };
            visit(element, [-Infinity, -Infinity, Infinity, Infinity]);
            const [start, top, end, bottom] = toEdges(own);
            const insets = seen.filter(([a, b, c, d]) => c > a && d > b)
                .map(([a, b, c, d]) => Math.min(a - start, b - top, end - c, bottom - d));
            return insets.length ? Math.round(Math.min(...insets) * 10) / 10 : null;
        }

        // Rects of the text in an element, where it is not cut off. Text is only
        // tested for being blank and never kept.
        function listTextRects(element) {
            const rects = [];
            let left = MAX_TEXTS;
            const visit = (box, limit) => {
                const { isSeen, clipsY, edges, nodes } = lookAt(box);
                if (!isSeen) return;
                const bottom = clipsY ? Math.min(limit, edges[3]) : limit;
                for (const node of nodes) {
                    if (left <= 0) return;
                    if (node.nodeType === 1) visit(node, bottom);
                    if (node.nodeType !== 3 || !/\S/.test(node.data)) continue;
                    left -= 1;
                    rects.push(...listRectsOf(node).filter((rect) => rect.top < bottom - 1));
                }
            };
            visit(element, Infinity);
            return rects;
        }

        // Whether the control that shows more or less of the description is cut off,
        // or lies on text. One with a background of its own hides that text on purpose.
        function readDescriptionToggle(root) {
            const { status, element: toggle } = locatePart(root, 'descriptionToggle');
            if (status !== STATUS.MEASURED) return { status };
            const details = find(root, 'details');
            const own = toggle.getBoundingClientRect();
            const style = window.getComputedStyle(toggle);
            const right = document.documentElement.clientWidth - window.scrollX;
            let isCut = own.left < -window.scrollX - 1 || own.left + own.width > right + 1 ||
                (isClipping(style.overflowX) && toggle.scrollWidth - toggle.clientWidth > 1);
            for (let box = toggle.parentNode; box && box !== details.parentNode; box = box.parentNode) {
                if (isCutBy(box, own)) isCut = true;
            }
            const isMasking = /^rgb\(/.test(style.backgroundColor ?? '');
            const isOnText = !isMasking && [...toggle.parentNode.children].filter((other) => other !== toggle)
                .flatMap(listTextRects).some(({ left, top, width, height }) =>
                    Math.min(left + width, own.left + own.width) - Math.max(left, own.left) > 2 &&
                    Math.min(top + height, own.top + own.height) - Math.max(top, own.top) > 2);
            return { status, isCut, isOnText };
        }

        function readChatFrame(root) {
            const chat = find(root, 'nativeChat');
            if (!chat || !isRendered(chat)) return { status: chat ? STATUS.NOT_RENDERED : STATUS.MISSING };
            return { status: STATUS.MEASURED, ...readFace(chat), ...readGround(chat), isCollapsed: chat.getAttribute('collapsed') !== null };
        }

        // The control that opens the closed chat, compared with the frame that looks
        // like one button with it. hits: what a finger would reach near the edges of the
        // frame and in its middle. Nothing is operated.
        function readChatToggle(root) {
            const { status, element: toggle } = locatePart(root, 'chatToggle');
            if (status !== STATUS.MEASURED) return { status };
            const chat = find(root, 'nativeChat');
            const own = toggle.getBoundingClientRect();
            const outer = chat.getBoundingClientRect();
            const style = window.getComputedStyle(toggle);
            const { content = 'none' } = window.getComputedStyle(toggle, '::after');
            const others = [...chat.querySelectorAll(PARTS.chatToggle)].filter((control) => control !== toggle &&
                !toggle.contains(control) && !control.contains(toggle) && isRendered(control) && isShown(control) !== false);
            const hits = { TOGGLE: 0, FRAME: 0, COVERED: 0, OWN_OVERLAY: 0, OUTSIDE: 0 };
            const [middleX, middleY] = [outer.left + outer.width / 2, outer.top + outer.height / 2];
            for (const [x, y] of [
                [middleX, middleY], [outer.left + 16, middleY], [outer.left + outer.width - 16, middleY],
                [middleX, outer.top + 4], [middleX, outer.top + outer.height - 4]
            ]) hits[describeHit(document.elementsFromPoint(x, y)[0], toggle, chat)] += 1;
            return {
                status,
                height: outer.height,
                sides: [
                    own.top - outer.top, outer.left + outer.width - own.left - own.width,
                    outer.top + outer.height - own.top - own.height, own.left - outer.left
                ],
                borders: px(style, ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'])
                    .map((value) => value || 0),
                isStatic: style.position === 'static',
                hasPseudo: !['none', 'normal'].includes(content),
                others: others.length,
                hits
            };
        }

        // What the details show for a closed chat, for its looks and for diagnosis only.
        // It is not certain that a control in it opens the chat. Texts are not compared.
        function readChatEntry(root) {
            const { status, element: entry } = locatePart(root, 'chatEntry');
            if (status !== STATUS.MEASURED) return { status };
            const details = find(root, 'details');
            const inner = listControls(entry);
            const chats = [...root.querySelectorAll(SELECTORS.nativeChat[1])];
            return {
                status, toggleStatus: locatePart(root, 'entryToggle').status, ...readFace(entry), ...readGround(entry),
                inset: readInset(entry),
                chats: chats.length,
                isChatCollapsed: chats.length === 1 && chats[0].getAttribute('collapsed') !== null,
                isWhole: entry.getAttribute('role') === 'button',
                controls: inner.length,
                isDisabled: [entry, ...inner].some(isDisabled),
                gapAbove: readGap(entry, details, -1),
                isLast: readGap(entry, details, 1) === NO_NEIGHBOUR
            };
        }

        // What the end of a touch has to do with the entry. path: where the event has
        // been, from its target on. Nothing of it is kept.
        function relateToEntry(path) {
            const { status, element: entry } = locatePart(locateRoot().element, 'chatEntry');
            if (status !== STATUS.MEASURED || !path.length) return { relation: 'UNKNOWN', entryId: null };
            const [target] = path;
            const relation = path.includes(entry) ? 'INSIDE' : target.contains?.(entry) ? 'AROUND' : 'ELSEWHERE';
            return { relation, entryId: idOf(entry) };
        }

        // Where the entry has room for a short text beside its heading, and what it
        // already uses itself. Only boxes are told, not the texts.
        function readEntryPlace() {
            return attempt(() => {
                const { status, element: entry } = locatePart(locateRoot().element, 'chatEntry');
                if (status !== STATUS.MEASURED) return { status };
                const own = entry.getBoundingClientRect();
                const style = window.getComputedStyle(entry);
                const used = ['::before', '::after'].map((name) => window.getComputedStyle(entry, name).content ?? 'none');
                const positionOf = (element) => window.getComputedStyle(element).position ?? 'static';
                const inner = [...entry.querySelectorAll('*')].filter(isRendered);
                // A box that is placed from something around the entry would move with it.
                const isLoose = (element) => {
                    if (positionOf(element) !== 'absolute') return false;
                    for (let box = element.parentNode; box !== entry; box = box.parentNode) {
                        if (positionOf(box) !== 'static') return false;
                    }
                    return true;
                };
                const isStatic = style.position === undefined || style.position === 'static';
                const title = inner.find(({ localName }) => localName === ENTRY_HEADING);
                const right = own.left + own.width;
                return {
                    status, isStatic, right: right - own.left,
                    hasBackground: ![undefined, '', 'none'].includes(style.backgroundImage),
                    isAnimated: ![undefined, '', 'none'].includes(style.animationName),
                    hasPseudo: used.some((content) => !['none', 'normal'].includes(content)),
                    hasLoose: isStatic && inner.some(isLoose),
                    color: (title && window.getComputedStyle(title).color) || 'currentcolor',
                    ...readGround(entry), ...readRoomBelow(entry, inner, own),
                    heading: title ? readHeadingRoom(entry, title, own) : null
                };
            });
        }

        // What is free at the lower edge of the entry, and how much of it is out of
        // sight because a box around it ends before.
        function readRoomBelow(entry, inner, own) {
            const end = own.top + own.height;
            const used = [...listTextRects(entry), ...inner.filter((box) => isControl(box) ||
                isPainted(window.getComputedStyle(box))).map((box) => box.getBoundingClientRect())]
                .map((box) => box.top + box.height);
            let visible = end;
            for (let box = entry.parentNode; box?.nodeType === 1; box = box.parentNode) {
                if (!isClipping(window.getComputedStyle(box).overflowY) || box === document.documentElement || box === document.body) continue;
                const { top, height } = box.getBoundingClientRect();
                visible = Math.min(visible, top + height);
            }
            return { roomBelow: Math.max(0, end - Math.max(own.top, ...used)), cutBelow: Math.max(0, end - visible) };
        }

        // The free part of the line of the heading, from the edge of the entry.
        function readHeadingRoom(entry, title, own) {
            const lines = listTextRects(title);
            if (!lines.length) return null;
            const top = Math.min(...lines.map((line) => line.top));
            const bottom = Math.max(...lines.map((line) => line.top + line.height));
            const boxes = [...entry.querySelectorAll('*')]
                .filter((box) => (isControl(box) || box.matches('img, svg, yt-icon')) && isRendered(box) && isShown(box) !== false).map((box) => box.getBoundingClientRect());
            const beside = [...lines, ...listTextRects(entry), ...boxes].filter((box) => box.width > 0 && box.top < bottom && box.top + box.height > top);
            const visible = document.documentElement.clientWidth - window.scrollX;
            const round = (value) => Math.round(value * 10) / 10;
            return {
                top: round(top - own.top), height: round(bottom - top),
                start: round(Math.max(...beside.map((box) => box.left + box.width)) - own.left),
                end: round(Math.min(own.left + own.width, visible) - own.left)
            };
        }

        const describeHit = (topmost, toggle, frame) => (!topmost ? 'OUTSIDE' : isOwnOverlay(topmost) ? 'OWN_OVERLAY'
            : toggle?.contains(topmost) ? 'TOGGLE' : frame.contains(topmost) ? 'FRAME' : 'COVERED');

        function readParts(root) {
            const readers = {
                title: readTitle, detailsBox: readDetailsBox, description: readDescription,
                descriptionToggle: readDescriptionToggle, chatFrame: readChatFrame, chatToggle: readChatToggle,
                chatEntry: readChatEntry, channel: readChannel
            };
            return Object.fromEntries(Object.entries(readers).map(([name, readPart]) => [name, attempt(() => readPart(root))]));
        }

        // What an event of the user has met: one word, and where in the closed chat or
        // its entry, in percent. Neither the event nor its target is kept.
        function describeTap({ target, clientX, clientY }) {
            const root = locateRoot().element;
            const place = (box) => {
                const { left, top, width, height } = box.getBoundingClientRect();
                const at = [(clientX - left) / width, (clientY - top) / height];
                return at.every((part) => part >= 0 && part <= 1) ? at.map((part) => Math.round(part * 100)) : null;
            };
            const chat = find(root, 'nativeChat');
            if (chat && isRendered(chat)) {
                const hit = describeHit(target, locatePart(root, 'chatToggle').element, chat);
                const at = place(chat);
                if (at || hit === 'TOGGLE' || hit === 'FRAME') return { on: hit, at };
            }
            const { status, element: entry } = locatePart(root, 'chatEntry');
            const at = status === STATUS.MEASURED ? place(entry) : null;
            if (at || (status === STATUS.MEASURED && entry.contains(target))) return { on: describeEntryHit(root, entry, target), at };
            // Not known to be the entry, but it could be one.
            return { on: isIn(target, ENTRY_BOX) ? 'CANDIDATE' : isInDetails(target) ? 'DETAILS' : 'OTHER', at: null };
        }

        function describeEntryHit(root, entry, target) {
            const hit = describeHit(target, locatePart(root, 'entryToggle').element, entry);
            if (hit === 'COVERED') return isIn(target, SIDE_DRAWER) ? 'ENTRY_SIDE_DRAWER' : 'ENTRY_COVERED';
            if (hit === 'OWN_OVERLAY') return 'ENTRY_OWN_OVERLAY';
            const button = listControls(entry).find((control) => control.contains(target));
            if (button?.localName === 'a') return 'ENTRY_LINK';
            if (button && !isControl(entry)) return 'ENTRY_OTHER_CONTROL';
            if (button) return isDisabled(button) ? 'ENTRY_DISABLED_BUTTON' : 'ENTRY_BUTTON';
            return hit === 'TOGGLE' ? 'ENTRY_CARD' : 'ENTRY_NO_CONTROL';
        }

        const find = (root, name) => attempt(() => locateIn(root, name)).element ?? null;

        const isShown = (element) =>
            element?.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? null;

        // True for the player, video or chat and for anything that contains them.
        function affectsGeometry(node) {
            // Each fading button ends a transition. Most hold none of these, rendered or
            // not, which is known without a layout.
            if (node?.nodeType !== 1 || !(node.matches(GEOMETRY) || node.querySelector(GEOMETRY))) return false;
            const root = attempt(locateRoot).element;
            return ['player', 'video', 'nativeChat'].map((name) => find(root, name))
                .some((element) => element && node.contains(element));
        }

        // isMenuOnly: nothing but the settings menu has been told to have changed since the
        // last reading of this kind. Everything else is then as it was read, as long as the
        // page is the same, is scrolled to the same place, and nothing was written.
        function read({ isMenuOnly = false } = {}) {
            const isFirst = Boolean(pass) && !pass.isRead;
            if (isFirst) pass.isRead = true;
            const readings = inOneReading(() => (isMenuOnly && readMenuOnly()) || readAll(), isFirst ? pass.known : undefined);
            if (isFirst) kept = trace ? null : readings;
            return readings;
        }
        let kept = null; // the reading that the last pass began with
        const forgetReading = () => { kept = null; };
        function readMenuOnly() {
            if (!kept) return null;
            const now = { identity: readIdentity(), clientViewport: readClientViewport(), visualViewport: readVisualViewport(), scroll: readScroll() };
            const isSame = Object.entries(now).every(([name, reading]) => JSON.stringify(reading) === JSON.stringify(kept[name]));
            return isSame ? { ...kept, touchControls: attempt(() => readTouchControls(attempt(locateRoot).element)) } : null;
        }
        function readAll() {
            const root = attempt(locateRoot);
            const isPage = isReadingPage();
            const elements = { page: { status: STATUS.MEASURED, selector: null, nodeId: idOf(document.documentElement), rect: null } };
            for (const name of ELEMENTS) {
                elements[name] = {
                    selector: null,
                    nodeId: null,
                    rect: null,
                    ...attempt(() => measure(locateIn(root.element, name)))
                };
            }
            const fullscreen = attempt(() => readFullscreen(
                ...['player', 'video', 'nativeChat'].map((name) => find(root.element, name))));
            const stage = readStage(root.element, trace || readsChat || fullscreen.state !== 'NONE');
            if (readsColumn && isPage) {
                elements.column = {
                    selector: null, nodeId: null, rect: null, ...attempt(() => measure(locateColumn(root.element)))
                };
                elements.infoRow = {
                    selector: null, nodeId: null, rect: null, ...attempt(() => measure(locateInfoRow(root.element)))
                };
            }
            stackNodes = null;
            const chatStack = readsChat && isPage ? attempt(() => readChatStack(root.element)) : null;
            if (chatStack) {
                for (const [name, element] of [
                    ['chatStack', stackNodes?.stack], ['chatBlock', stackNodes?.block], ['playerBlock', stackNodes?.playerBlock]
                ]) {
                    elements[name] = {
                        selector: null, nodeId: null, rect: null, ...attempt(() => measure({
                            status: element ? STATUS.MEASURED : STATUS.MISSING, element: element ?? null, selector: null
                        }))
                    };
                }
            }
            if (readsDetails && isPage) {
                for (const name of PART_NAMES) {
                    elements[name] = {
                        selector: null, nodeId: null, rect: null, ...attempt(() => measure(locatePart(root.element, name)))
                    };
                }
            }
            const isFullscreenRead = isReadingFullscreen();
            const boxes = isFullscreenRead ? Object.keys(PLAYER_BOXES) : isTouch() ? ['controlBar'] : [];
            if (boxes.length) {
                for (const name of boxes) {
                    elements[name] = {
                        selector: null, nodeId: null, rect: null, ...attempt(() => measure(locatePlayerBox(root.element, name)))
                    };
                }
            }
            if (isFullscreenRead) {
                elements.chatPanel = {
                    selector: null, nodeId: null, rect: null, ...attempt(() => measure(locateChatPanel(root.element)))
                };
                elements.playlistPanel = {
                    selector: null, nodeId: null, rect: null, ...attempt(() => measure(locatePlaylistPanel(root.element)))
                };
                elements.infoPanel = {
                    selector: null, nodeId: null, rect: null, ...attempt(() => measure(locateInfoPanel(root.element)))
                };
                if (isTouch()) {
                    elements.playlistButton = {
                        selector: null, nodeId: null, rect: null, ...attempt(() => measure(locatePlaylistButton(root.element)))
                    };
                }
            }
            return {
                identity: readIdentity(),
                watchRoot: {
                    selector: null,
                    nodeId: null,
                    rect: null,
                    ...(root.status === STATUS.ERROR ? root : attempt(() => measure(root)))
                },
                domVideoId: readDomVideoId(root),
                layoutViewport: readLayoutViewport(),
                clientViewport: readClientViewport(),
                visualViewport: readVisualViewport(),
                scroll: readScroll(),
                elements,
                fullscreen,
                stage,
                ...(readsColumn && isPage && { column: attempt(() => readColumn(root.element)) }),
                ...(chatStack && { chatStack }),
                ...(readsTheatre && { theatre: attempt(() => readTheatre(root.element)) }),
                ...(readsTheatre && { drag: attempt(() => readDrag(root.element)) }),
                ...(isFullscreenRead && { playerParts: attempt(() => readPlayerParts(root.element)) }),
                ...(readsTheatre && isPage && { pageOrder: attempt(() => readPageOrder(root.element)) }),
                ...(readsTouch && { touchControls: attempt(() => readTouchControls(root.element)) }),
                ...(isFullscreenRead && isTouch() && { panelToggles: attempt(() => readPanelToggles(root.element)) }),
                ...(readsDetails && isPage && { parts: readParts(root.element) }),
                ...(unwatched.size > 0 && { unwatched: [...unwatched] }),
                overflow: {
                    document: attempt(() =>
                        measureOverflow(document.scrollingElement ?? document.documentElement)),
                    watchRoot: attempt(() => measureOverflow(root.element)),
                    details: attempt(() =>
                        measureOverflow(locateIn(root.element, 'details').element))
                },
                ...(trace && { trace: diagnosis.readTrace(root.element, fullscreen, stage) })
            };
        }

        // The live element behind a snapshot entry, or null when it is not measurable.
        function resolve(name) {
            const { status, element } = attempt(() => whichBox(() => {
                if (name === 'page') return { status: STATUS.MEASURED, element: document.documentElement };
                const root = locateRoot();
                if (name === 'watchRoot') return root;
                if (STACK_BOXES.includes(name)) return resolveStack(root.element, name);
                if (PART_NAMES.includes(name)) return locatePart(root.element, name);
                if (name === 'infoRow') return locateInfoRow(root.element);
                if (name === 'chatPanel') return locateChatPanel(root.element);
                if (name === 'playlistPanel') return locatePlaylistPanel(root.element);
                if (name === 'infoPanel') return locateInfoPanel(root.element);
                if (Object.hasOwn(PLAYER_BOXES, name)) return locatePlayerBox(root.element, name);
                return name === 'column' ? locateColumn(root.element) : locateIn(root.element, name);
            }));
            return status === STATUS.MEASURED ? { element, nodeId: idOf(element) } : null;
        }

        // Runs callback once, after the next layout and before that is painted. The
        // page's own resize observers are older and run first. Returns a function
        // that cancels it, or null when it is not possible.
        function beforeNextPaint(name, callback) {
            const target = resolve(name)?.element;
            if (!target || !window.ResizeObserver) return null;
            // A new observation of a box with a size always reports once.
            const observer = new window.ResizeObserver(() => {
                observer.disconnect();
                callback();
            });
            observer.observe(target);
            return () => observer.disconnect();
        }

        const first = (selectors) => document.querySelector(selectors.join(', '));

        // What only some features need observed: the names that could not be found. The
        // others go on; what depends on it is not corrected, because its changes would
        // not be noticed (feature-capability.js).
        const unwatched = new Set();
        function findOptional(name, find) {
            const found = attempt(find);
            if (Array.isArray(found)) return found.filter(Boolean);
            unwatched.add(name);
            return [];
        }

        // What to watch for structural change. Until a watch root exists, the
        // narrowest available container is watched; afterwards only the root
        // and the child list of its parent.
        const getMutationTargets = () => whichBox(listMutationTargets);
        function listMutationTargets() {
            const roots = [...document.querySelectorAll(SELECTORS.watchRoot.join(', '))];
            if (!roots.length) {
                const anchor = first(SELECTORS.pageManager) ?? first(SELECTORS.app) ??
                    document.body ?? document.documentElement;
                return anchor ? [{ target: anchor, options: { childList: true, subtree: true } }] : [];
            }
            const parents = new Set(roots.map((root) => root.parentNode).filter(Boolean));
            return [
                // The theme can change while the page stays.
                ...(readsDetails ? [{
                    target: document.documentElement, options: { attributes: true, attributeFilter: [THEME_ATTRIBUTE] }
                }] : []),
                ...roots.flatMap((target) => [
                    { target, options: { childList: true, subtree: true } },
                    { target, options: { attributes: true, attributeFilter: [DOM_VIDEO_ID_ATTRIBUTE, 'hidden'] } }
                ]),
                ...[...parents].map((target) => ({ target, options: { childList: true } })),
                // In fullscreen other corrections go by these, and no size may tell.
                ...(isTouch() && readFullscreenKind() !== 'NONE' ? roots.map((root) => find(root, 'player')).filter(Boolean)
                    .map((target) => ({ target, options: { attributes: true, attributeFilter: [...TOUCH_MARKERS] } })) : []),
                ...(isTouch() ? roots.map((root) => find(root, 'player')?.querySelector(TOUCH_BUTTONS.settings)).filter(Boolean)
                    .map((target) => ({ target, options: { attributes: true, attributeFilter: [MENU_OPEN] } })) : []),
                // Whether the bar can be moved, which a live stream may tell later.
                ...(isTouch() && isReadingFullscreen() ? roots.map((root) => find(root, 'player')?.querySelector(SEEK_BAR)).filter(Boolean)
                    .map((target) => ({ target, options: { attributes: true, attributeFilter: ['aria-disabled'] } })) : []),
                // The page offers these or not, as with another video or a device to cast to.
                ...(isTouch() && isReadingPage() ? roots.flatMap((root) => [...(find(root, 'player')?.querySelectorAll(UNFOLDED) ?? [])])
                    .map((target) => ({ target, options: { attributes: true, attributeFilter: ['style'] } })) : []),
                ...(isReadingFullscreen() ? roots.map((root) => find(root, 'player')?.querySelector(TIME_DISPLAY)).filter(Boolean)
                    .map((target) => ({ target, options: { attributes: true, attributeFilter: ['class'] } })) : []),
                // The chat can be toggled without a size change. The playlist is of
                // interest for diagnosis only.
                ...roots.flatMap((root) => {
                    const toggled = [
                        ...(watchesMore || readsChat || readFullscreenKind() !== 'NONE' ? SELECTORS.nativeChat : []),
                        ...(watchesMore ? SELECTORS.playlist : [])
                    ];
                    return toggled.length ? [...root.querySelectorAll(toggled.join(', '))].map((target) => ({
                        target,
                        options: { attributes: true, attributeFilter: ['collapsed', 'hidden', 'class', 'style'] }
                    })) : [];
                })
            ];
        }

        const getResizeTargets = () => whichBox(listResizeTargets);
        function listResizeTargets() {
            const isPage = isReadingPage();
            unwatched.clear();
            const roots = [...document.querySelectorAll(SELECTORS.watchRoot.join(', '))];
            const inRoots = (find) => () => roots.flatMap(find);
            const findElements = (name) => (root) => [...root.querySelectorAll(SELECTORS[name].join(', '))];
            return [...new Set([
                ...roots,
                ...(readsColumn && isPage ? [
                    ...findOptional('column', inRoots((root) => [locateColumn(root).element])),
                    ...findOptional('controls', inRoots((root) => [...findControlBoxes(root)]))
                ] : []),
                ...(readsDetails && isPage ? PART_NAMES.flatMap((name) =>
                    findOptional(name, inRoots((root) => [locatePart(root, name).element]))) : []),
                // Without these nothing can be corrected safely, so a failure is one of all.
                ...BASE_ELEMENTS.flatMap((name) => roots.flatMap(findElements(name))),
                ...[...ELEMENTS.filter((name) => !BASE_ELEMENTS.includes(name)), ...(watchesMore ? ['chatIframe'] : [])]
                    .flatMap((name) => findOptional(name, inRoots(findElements(name)))),
                ...(isReadingFullscreen() ? findOptional('chatPanel', inRoots((root) => [locateChatPanel(root).element])) : []),
                ...(isReadingFullscreen() ? findOptional('playlistPanel', inRoots((root) => [locatePlaylistPanel(root).element])) : []),
                ...(isReadingFullscreen() ? findOptional('infoPanel', inRoots((root) => [locateInfoPanel(root).element])) : []),
                // The page sizes its controls later than the player. The button between the
                // groups loses its box each time they hide, which matters only until it is placed.
                ...(isReadingFullscreen() ? findOptional('playerControls', inRoots((root) => {
                    const isPlaced = locatePlayerBox(root, 'gridButtons').element?.getAttribute(GRID_MARKER) != null;
                    return ['controlBar', 'leftControls', 'rightControls', ...(isPlaced ? [] : ['gridButton'])]
                        .map((name) => locatePlayerBox(root, name).element);
                })) : []),
                // It comes and goes with a playlist, without a change of the other boxes.
                ...(isReadingFullscreen() && isTouch() ? findOptional('playlistButton',
                    inRoots((root) => [locatePlaylistButton(root).element])) : []),
                // No event tells that content has made the page wider. A phone then
                // lays out what is fixed as wide as the page.
                ...(readsColumn && isPage && roots.length ? findOptional('header', () => [document.querySelector(HEADER)]) : [])
            ])];
        }

        // The controls of the details and the boxes around them. A row that cuts off
        // what does not fit keeps its own size when its content changes.
        function findControlBoxes(root) {
            const details = find(root, 'details');
            const boxes = new Set();
            for (const control of [...(details?.querySelectorAll(CONTROLS) ?? [])].slice(0, MAX_CONTROLS)) {
                boxes.add(control);
                for (let box = control.parentNode; box !== details && boxes.size < MAX_CONTROLS + MAX_CONTROL_BOXES; box = box.parentNode) {
                    boxes.add(box);
                }
            }
            // What is beside a control moves it when it grows.
            for (const parent of new Set([...boxes].map(({ parentNode }) => parentNode))) {
                if (parent === details) continue;
                for (const box of parent.children) {
                    if (boxes.size >= MAX_CONTROLS + MAX_CONTROL_BOXES) return boxes;
                    boxes.add(box);
                }
            }
            return boxes;
        }

        const isIn = (node, selector) => {
            for (let box = node; box?.nodeType === 1; box = box.parentNode) {
                if (box.matches(selector)) return true;
            }
            return false;
        };
        const isInDetails = (node) => isIn(node, SELECTORS.details[0]);

        // Another title or name can have the same size as the last one, as long as it is
        // cut off. The boxes around the chat change only when it is opened or closed.
        const isPartMutation = ({ target }) => isIn(target, SELECTORS.nativeChat[1]) ||
            ((isIn(target, PARTS.title) || isIn(target, CHANNEL_NAMES)) && isInDetails(target));

        const isMenuMutation = ({ type, attributeName }) => type === 'attributes' && attributeName === MENU_OPEN;

        function isRelevantMutation(record) {
            if (record.type === 'attributes') return record.attributeName !== MENU_OPEN || isMenuNews(record.target);
            const nodes = [...record.addedNodes, ...record.removedNodes].filter(({ nodeType }) => nodeType === 1);
            // The time, a caption: text in the player, several times a second.
            if (!nodes.length && isIn(record.target, SELECTORS.player[0])) return false;
            const isAnyOf = (selector) => nodes.some((node) => node.matches(selector) || node.querySelector(selector) !== null);
            if (isAnyOf(relevantSelector)) return true;
            // Where this cannot be told it counts as relevant: one measurement more.
            return attempt(() => (readsDetails && isReadingPage() && isPartMutation(record)) ||
                // The page fills in the buttons of the video one by one.
                (isTouch() && isAnyOf(UNFOLDED_NODES) && isIn(record.target, SELECTORS.player[0])) ||
                (isReadingFullscreen() && isTouch() && nodes.length > 0 &&
                    (isIn(record.target, QUICK_ACTIONS) || isAnyOf(PLAYLIST_BUTTON))) ||
                // Controls that come or go. Text that is updated is not of interest.
                (readsColumn && isReadingPage() && isInDetails(record.target) && isAnyOf(CONTROLS))) !== false;
        }

        diagnosis = diagnose?.({
            window, document, STATUS, SELECTORS, PARTS, PART_NAMES, ENTRY_BOX, CHAT_TOGGLE_BOX,
            attempt, idOf, isRendered, isShown, isOwnOverlay, isControl, isDisabled, isClipping, isIn,
            find, first, locate, locateRoot, locateColumn, locatePart,
            measureOverflow, readIdentity, readFullscreen, readVideoStyle, readParts, describeTap,
            getStackNodes: () => stackNodes
        }) ?? null;

        return {
            ...diagnosis?.reads,
            read, inOnePass, readIdentity, readClientViewport, readFullscreenKind, resolve, beforeNextPaint,
            getMutationTargets, getResizeTargets, isRelevantMutation, isMenuMutation, forgetReading,
            affectsGeometry, isDragNews, readPositions, describeTap, describeSwipeStart, describeSwipeEnd, relateToEntry, readEntryPlace
        };
    }

    const api = { SELECTORS, STATUS, MENU_CLASSES, MENU_PICTURES, createAdapter };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
