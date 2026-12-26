// Diagnosis only: more reads of the page for a report, added to the adapter by a
// diagnostic or trial build. The product does not ship this file. Read-only like the
// adapter itself, whose way to find and measure things it is given: labels, numbers
// and fixed words, but no text, address or content.
(function (global) {
    // Diagnosis: layout containers that may be named in a report. Other ids are
    // reported as OTHER_ID so that no page-specific value can leak.
    const LAYOUT_IDS = Object.freeze([
        'content', 'page-manager', 'masthead', 'masthead-container', 'columns', 'primary', 'primary-inner',
        'secondary', 'secondary-inner', 'below', 'related', 'comments', 'panels', 'contents', 'container',
        'title', 'description', 'description-inline-expander', 'snippet', 'expand', 'collapse', 'above-the-fold',
        'top-row', 'bottom-row', 'owner', 'actions', 'show-hide-button', 'teaser-carousel',
        'player', 'player-container', 'player-container-outer', 'player-container-inner', 'player-wide-container',
        'full-bleed-container', 'player-full-bleed-container', 'panels-full-bleed-container',
        'single-column-container', 'movie_player', 'ytd-player', 'chat', 'chat-container', 'chatframe', 'playlist',
        'meta', 'above-the-fold', 'title', 'top-row', 'bottom-row', 'owner', 'actions', 'actions-inner', 'menu',
        'description', 'description-inner', 'items', 'header', 'guide', 'clarify-box', 'alerts', 'cinematics-container'
    ]);
    const MAX_BOXES = 40;
    const MAX_DEPTH = 12;
    const MAX_PATH_BOXES = 40;
    const MAX_PATH_DEPTH = 30;
    const MAX_PATH_BRANCHES = 3;
    const MAX_FIXED_BOXES = 6;
    const MAX_FIXED_DEPTH = 4;
    const MAX_CLIPPED_ROWS = 6;
    const MAX_LOST_CONTROLS = 4;
    const MAX_COLUMN_BOXES = 14;
    const MAX_CLIPPED_SEARCH = 600;
    const MAX_SPACING = 10;
    const MAX_ENTRY_BOXES = 10;
    // Diagnosis: the logo of the creator that the player lays over the picture. The
    // structure is that of the player files served in December 2026: a box, a
    // button in it, and the image. The button is there whether or not it does anything.
    const BRANDING = '.iv-branding';
    const BRANDING_IMAGE = '.branding-img';
    const MAX_BRANDINGS = 2;
    const MAX_BRANDING_PARTS = 12;
    const PLAYER_IN_AD = '.ad-showing, .ad-interrupting';
    const PLAYER_CONTROLS_HIDDEN = '.ytp-autohide, .ytp-hide-controls';
    // Other parts of the player, which are never taken for a logo.
    const PLAYER_LAYERS = Object.freeze({
        CAPTIONS: '.ytp-caption-window-container, .caption-window',
        AD: '.video-ads, .ytp-ad-module, .ytp-ad-player-overlay, .ytp-ad-overlay-container',
        END_SCREEN: '.ytp-ce-element, .html5-endscreen',
        CARD: '.iv-promo, .iv-drawer, .ytp-cards-teaser, .ytp-cards-button, .ytp-suggested-action, .ytp-featured-product, .ytp-paid-content-overlay',
        CONTROLS: '.ytp-chrome-bottom, .ytp-chrome-top, .ytp-gradient-bottom, .ytp-gradient-top, .ytp-popup, .ytp-tooltip, ' +
            '.ytp-large-play-button, .ytp-doubletap-ui-legacy, .ytp-fullscreen-quick-actions, .ytp-unified-seek-wrapper'
    });
    const CORNER_INSET = 32;

    // What it is given comes from createAdapter().
    function createDiagnosticReads({
        window, document, STATUS, SELECTORS, PARTS, PART_NAMES, ENTRY_BOX, CHAT_TOGGLE_BOX,
        attempt, idOf, isRendered, isShown, isOwnOverlay, isControl, isDisabled, isClipping, isIn,
        find, first, locate, locateRoot, locateColumn, locatePart,
        measureOverflow, readIdentity, readFullscreen, readVideoStyle, readParts, describeTap, getStackNodes
    }) {
        const PART_CANDIDATES = Object.freeze([
            'h1', '#description', '#expand', '#collapse', CHAT_TOGGLE_BOX, ENTRY_BOX, PARTS.chatEntry
        ]);
        // Names that may appear in a report about the entry; anything else is 'other'.
        const ENTRY_TAGS = Object.freeze([
            PARTS.chatEntry, 'yt-carousel-title-view-model', 'yt-carousel-item-view-model',
            'yt-text-carousel-item-view-model', 'button-view-model', 'button', 'a', 'div', 'span'
        ]);

        // Where one of the controls of readControls() is, and what cuts it off.
        function describeControlBox(control, { left, width, limit }) {
            const middle = left + width / 2;
            const by = middle >= limit.right ? limit.rightBy : middle <= limit.left ? limit.leftBy : null;
            return {
                // In page coordinates.
                ...mapNumbers({ left, right: left + width, limitLeft: limit.left, limitRight: limit.right },
                    (value) => value + window.scrollX),
                reason: middle >= limit.right ? (by ? 'CUT_OFF_RIGHT' : 'BEYOND_PAGE_RIGHT')
                    : middle <= limit.left ? (by ? 'CUT_OFF_LEFT' : 'BEYOND_PAGE_LEFT') : 'REACHABLE',
                cutBy: by && describeBox(by).label,
                use: describeUse(control)
            };
        }

        const mapNumbers = (object, change) =>
            Object.fromEntries(Object.entries(object).map(([name, value]) => [name, change(value)]));

        // Whether a control could be used at all, as far as styles tell. Something
        // that is not could be a decoration or a copy; that is a hint, not a proof.
        function describeUse(control) {
            const { visibility, pointerEvents, opacity } = window.getComputedStyle(control);
            if (visibility === 'hidden' || visibility === 'collapse') return 'INVISIBLE';
            if (pointerEvents === 'none') return 'NO_POINTER';
            if (Number.parseFloat(opacity) === 0) return 'TRANSPARENT';
            if (control.getAttribute('disabled') !== null) return 'DISABLED';
            return control.getAttribute('aria-hidden') === 'true' ? 'ARIA_HIDDEN' : 'USABLE';
        }

        // Diagnosis of controls that a setting has put out of reach, by the ids of
        // readControls(). Where they are and what is around them; no text, no
        // address, and nothing is operated.
        function describeControls(ids) {
            return attempt(() => {
                const details = find(locateRoot().element, 'details');
                const all = details ? [...details.querySelectorAll('button, a')].filter(isRendered) : [];
                const isSameBox = (a, b) => ['left', 'top', 'width', 'height']
                    .every((name) => Math.abs(a.getBoundingClientRect()[name] - b.getBoundingClientRect()[name]) <= 2);
                const rows = all.filter((control) => ids.includes(idOf(control))).slice(0, MAX_LOST_CONTROLS).map((control) => {
                    const around = [];
                    for (let box = control.parentNode; box && around.length < 6; box = box.parentNode) {
                        around.push(describeBox(box).label);
                        if (box === details) break;
                    }
                    const others = all.filter((other) => other !== control);
                    return {
                        id: idOf(control),
                        label: describeBox(control).label,
                        around,
                        width: control.getBoundingClientRect().width,
                        // The same thing may be there twice: one inside the other, or on top.
                        relation: others.some((other) => other.contains(control)) ? 'INSIDE_ANOTHER'
                            : others.some((other) => control.contains(other)) ? 'AROUND_ANOTHER'
                                : others.some((other) => isSameBox(control, other)) ? 'SAME_PLACE' : 'ALONE'
                    };
                });
                return { status: STATUS.MEASURED, rows };
            });
        }

        const isChatIframe = (node) => Boolean(node) && find(find(locateRoot().element, 'nativeChat'), 'chatIframe') === node;

        // Which boxes the parts are, and how many candidates there are. One reading on
        // request; labels and numbers only.
        function describeParts() {
            return attempt(() => {
                const root = locateRoot().element;
                if (!root) return { status: STATUS.UNAVAILABLE };
                const chat = find(root, 'nativeChat');
                const describe = (element) => {
                    const { label, rect, position, overflowX } = describeBox(element);
                    return { label, rect, content: [element.scrollWidth, element.scrollHeight], position, overflowX };
                };
                return {
                    status: STATUS.MEASURED,
                    candidates: Object.fromEntries(PART_CANDIDATES.map((selector) => {
                        const all = [...root.querySelectorAll(selector)];
                        return [selector, [all.length, all.filter(isRendered).length]];
                    })),
                    boxes: Object.fromEntries(PART_NAMES.map((name) => {
                        const found = locatePart(root, name);
                        return [name, found.status === STATUS.MEASURED ? describe(found.element) : found.status];
                    })),
                    entry: describeEntry(root),
                    chat: chat && isRendered(chat) ? describe(chat) : STATUS.MISSING,
                    chatChildren: chat ? [...chat.children].filter(isRendered).slice(0, 5).map(describe) : [],
                    readings: readParts(root)
                };
            });
        }

        // How the entry is built and what a finger would reach across it, so that
        // another structure can be recognised from a report.
        function describeEntry(root) {
            const all = [...root.querySelectorAll(ENTRY_BOX)].filter(isRendered);
            if (all.length !== 1) return { status: all.length ? STATUS.AMBIGUOUS : STATUS.MISSING };
            const [box] = all;
            const { left, top, width, height } = box.getBoundingClientRect();
            const rows = [];
            const visit = (element, depth) => {
                if (rows.length >= MAX_ENTRY_BOXES || !isRendered(element)) return;
                const own = element.getBoundingClientRect();
                const { overflowX, touchAction } = window.getComputedStyle(element);
                // Plain boxes tell nothing, unless they can be scrolled or cut something off.
                if (isControl(element) || element.localName.includes('-') || depth === 0 || isClipping(overflowX)) {
                    rows.push([
                        depth, ENTRY_TAGS.includes(element.localName) ? element.localName : 'other',
                        [own.left - left, own.top - top, own.width, own.height],
                        [
                            ...(isControl(element) ? ['CONTROL'] : []), ...(isDisabled(element) ? ['DISABLED'] : []),
                            ...(isClipping(overflowX) ? [overflowX] : []),
                            ...(touchAction && touchAction !== 'auto' ? [safeText(touchAction)] : [])
                        ].join(' ')
                    ]);
                }
                for (const child of element.children) visit(child, depth + 1);
            };
            visit(box, 0);
            const chats = [...root.querySelectorAll(SELECTORS.nativeChat[1])];
            return {
                status: STATUS.MEASURED,
                across: [0.01, 0.04, 0.25, 0.5, 0.75, 0.96, 0.99].map((part) => {
                    const [clientX, clientY] = [left + width * part, top + height / 2];
                    // The panel of the diagnosis is open while this is read.
                    const target = document.elementsFromPoint(clientX, clientY).find((other) => !isOwnOverlay(other));
                    return target ? describeTap({ target, clientX, clientY }).on : 'OUTSIDE';
                }),
                chats: chats.map((chat) => [isRendered(chat), chat.getAttribute('collapsed') !== null]).slice(0, 3),
                rows
            };
        }

        // Who holds the vertical space around the chat: margins and paddings of
        // the boxes from the shared ancestor down to it. One reading on request.
        function readChatSpacing() {
            return attempt(() => {
                const stackNodes = getStackNodes();
                if (!stackNodes) return { status: STATUS.UNAVAILABLE };
                const rows = [];
                for (let node = stackNodes.chat; node && node !== stackNodes.stack.parentNode; node = node.parentNode) {
                    for (const element of [node, node.previousElementSibling].filter(Boolean)) {
                        if (!isRendered(element) || rows.length >= MAX_SPACING) continue;
                        const { label, rect, margin, padding } = describeBox(element);
                        rows.push({ label, top: rect[0], height: rect[3], margin: [margin[0], margin[2]], padding: [padding[0], padding[2]] });
                    }
                }
                return { status: STATUS.MEASURED, rows };
            });
        }

        // The frame of whatever page is shown now: header, navigation at the left
        // and main area. A watch page that is kept but hidden is not the page.
        function readPageFrame() {
            return attempt(() => {
                const { clientWidth, clientHeight, scrollWidth } = document.documentElement;
                const visual = window.visualViewport;
                const edges = (element) => {
                    if (!element) return STATUS.MISSING;
                    if (!isRendered(element) || isShown(element) === false) return STATUS.NOT_RENDERED;
                    const { left, width } = element.getBoundingClientRect();
                    return [left + window.scrollX, left + window.scrollX + width];
                };
                const header = document.querySelector('ytd-masthead');
                const pages = [...(first(SELECTORS.pageManager)?.children ?? [])]
                    .filter((page) => isRendered(page) && isShown(page) !== false);
                return {
                    status: STATUS.MEASURED,
                    client: [clientWidth, clientHeight],
                    inner: window.innerWidth,
                    scrollWidth,
                    scrollX: window.scrollX,
                    visual: visual ? [visual.width, visual.scale, visual.offsetLeft] : null,
                    screen: [window.screen?.width, window.screen?.height],
                    drawer: edges(document.querySelector('tp-yt-app-drawer#guide') ?? document.querySelector('#guide')),
                    rail: edges(document.querySelector('ytd-mini-guide-renderer')),
                    main: edges(pages[0]),
                    header: edges(header),
                    headerEnd: edges(header?.querySelector('#end')),
                    isWatchShown: pages.some((page) => page.matches(SELECTORS.watchRoot[0])),
                    markers: document.querySelectorAll('*[data-ynv-column-fit], *[data-ynv-info-lines], *[data-ynv-chat-fit], *[data-ynv-chat-lift], *[data-ynv-chat-follow], *[data-ynv-chat-shrink], *[data-ynv-chat-hold], *[data-ynv-title], *[data-ynv-details-card], *[data-ynv-flat], *[data-ynv-more], *[data-ynv-chat-card], *[data-ynv-chat-hit]').length
                };
            });
        }

        // Fixed boxes near the top of the page, such as header and menus. They
        // follow the widened page, or widen it themselves.
        function readFixedBoxes() {
            return attempt(() => {
                const root = locateRoot().element;
                const boxes = [];
                let truncated = false;
                let level = [...(document.body?.children ?? [])];
                for (let depth = 0; level.length && depth < MAX_FIXED_DEPTH; depth += 1) {
                    const next = [];
                    for (const element of level) {
                        if (element === root || isOwnOverlay(element) || !isRendered(element)) continue;
                        if (window.getComputedStyle(element).position !== 'fixed') {
                            next.push(...element.children);
                        } else if (boxes.length < MAX_FIXED_BOXES) {
                            const { label, rect } = describeBox(element);
                            boxes.push({ label, left: rect[1], width: rect[2] });
                        } else truncated = true;
                    }
                    level = next;
                }
                return { status: STATUS.MEASURED, truncated, boxes };
            });
        }

        // Every width the browser reports, taken together so they can be compared.
        function readPage() {
            const { clientWidth, clientHeight, scrollWidth, scrollHeight } = document.documentElement;
            return {
                status: STATUS.MEASURED,
                clientWidth, clientHeight, scrollWidth, scrollHeight,
                screenWidth: window.screen?.width,
                screenHeight: window.screen?.height,
                orientation: window.screen?.orientation?.type
            };
        }

        function readPlaylist(playlist) {
            if (!playlist) return { status: STATUS.UNAVAILABLE, collapsed: null, visible: null, overflowX: null };
            return {
                status: STATUS.MEASURED,
                collapsed: playlist.getAttribute('collapsed') !== null,
                visible: isShown(playlist),
                overflowX: measureOverflow(playlist).overflowX ?? null
            };
        }

        // --- diagnosis: a logo of the creator over the picture ---

        // One word for what is on top at a point. Its content is not looked at.
        function describePlayerHit(x, y, player, video, isSelf = () => false) {
            const [topmost] = document.elementsFromPoint(x, y);
            if (!topmost) return 'OUTSIDE_VIEW';
            // What is below the diagnosis cannot be told.
            if (isOwnOverlay(topmost)) return 'NOT_OBSERVED';
            if (isSelf(topmost)) return 'SELF';
            if (topmost === video) return 'VIDEO';
            if (!player.contains(topmost)) return 'EXTERNAL';
            return Object.keys(PLAYER_LAYERS).find((name) => isIn(topmost, PLAYER_LAYERS[name])) ?? 'PLAYER_OTHER';
        }

        const findBrandingImage = (box) => [...box.querySelectorAll(BRANDING_IMAGE)].find(isRendered) ?? null;

        function listUpTo(player, start) {
            const nodes = [];
            for (let node = start; node && node !== player; node = node.parentNode) nodes.push(node);
            return nodes;
        }

        function describeBrandingBox(box, player, video) {
            const image = findBrandingImage(box);
            // The image is what is seen; the box around it can be larger.
            const shown = image ?? box;
            const { top, left, width, height } = shown.getBoundingClientRect();
            const around = listUpTo(player, box);
            const nodes = [...[...box.querySelectorAll('*')].slice(0, MAX_BRANDING_PARTS), ...around];
            const roles = nodes.map((node) => node.getAttribute('role'));
            const isLink = nodes.some((node) => node.localName === 'a' && node.getAttribute('href') !== null) || roles.includes('link');
            const buttons = nodes.filter((node) => node.localName === 'button' || node.getAttribute('role') === 'button');
            const clues = {
                LINK: isLink,
                BUTTON: buttons.length > 0,
                DISABLED: buttons.some((node) => node.disabled === true || node.getAttribute('aria-disabled') === 'true'),
                FOCUSABLE: nodes.some((node) => node.tabIndex >= 0),
                IMAGE_ROLE: roles.some((role) => ['img', 'presentation', 'none'].includes(role)),
                OTHER_ROLE: roles.some((role) => role !== null && !['img', 'presentation', 'none', 'button', 'link'].includes(role)),
                HIDDEN_FROM_READERS: nodes.some((node) => node.getAttribute('aria-hidden') === 'true'),
                IGNORES_POINTER: window.getComputedStyle(shown).pointerEvents === 'none',
                IMAGE_NOT_LOADED: Boolean(image) && !(image.complete && image.naturalWidth > 0)
            };
            const isSelf = (node) => box.contains(node);
            const target = buttons.find(isRendered)?.getBoundingClientRect();
            const opacities = listUpTo(player, shown).map((node) => Number.parseFloat(window.getComputedStyle(node).opacity));
            return {
                structure: image ? 'KNOWN' : 'WITHOUT_IMAGE',
                rect: { top, left, width, height },
                // The larger of the two can be what a finger reaches.
                tapSize: target ? [target.width, target.height] : null,
                opacity: opacities.reduce((product, value) => product * value, 1),
                clues: Object.keys(clues).filter((name) => clues[name]),
                hits: [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]
                    .map(([x, y]) => describePlayerHit(left + width * x, top + height * y, player, video, isSelf))
            };
        }

        // One reading on request: only the known structure, in the player that holds the
        // current video. Neither a place nor a look makes a candidate, and finding none
        // does not tell that a logo belongs to the video itself.
        function describeBranding() {
            return attempt(() => {
                const root = locateRoot().element;
                const [player, video] = ['player', 'video'].map((name) => locate(root, SELECTORS[name]));
                const missing = [['player', player], ['video', video]].find(([, { status }]) => status !== STATUS.MEASURED);
                if (missing) return { status: STATUS.UNAVAILABLE, reason: `${missing[0]}:${missing[1].status}` };
                const area = player.element;
                if (!area.contains(video.element)) return { status: STATUS.UNAVAILABLE, reason: 'video-outside-player' };
                const has = (selector) => area.matches(selector) || area.querySelector(selector) !== null;
                if (has(PLAYER_IN_AD)) return { status: 'OUT_OF_SCOPE', reason: 'ad-showing' };

                const matches = [...area.querySelectorAll(BRANDING)];
                const isOther = (box) => isIn(box.parentNode, BRANDING) ||
                    Object.values(PLAYER_LAYERS).some((selector) => isIn(box, selector));
                const boxes = matches.filter((box) => !isOther(box));
                const rendered = boxes.filter((box) => {
                    const face = findBrandingImage(box) ?? box;
                    if (!isRendered(face)) return false;
                    const { width, height } = face.getBoundingClientRect();
                    return width > 0 && height > 0;
                });
                const shown = rendered.filter((box) => isShown(findBrandingImage(box) ?? box) !== false);
                const { top, left, width, height } = video.element.getBoundingClientRect();
                const inset = [Math.min(CORNER_INSET, width / 4), Math.min(CORNER_INSET, height / 4)];
                const corner = (isRight, isBottom) => describePlayerHit(
                    isRight ? left + width - inset[0] : left + inset[0], isBottom ? top + height - inset[1] : top + inset[1],
                    area, video.element);
                return {
                    status: shown.length > 1 ? STATUS.AMBIGUOUS : shown.length ? STATUS.MEASURED
                        : rendered.length ? 'NOT_VISIBLE' : boxes.length ? STATUS.NOT_RENDERED : 'NOT_FOUND',
                    counts: [matches.length, boxes.length, rendered.length, shown.length],
                    controls: has(PLAYER_CONTROLS_HIDDEN) ? 'HIDDEN' : 'SHOWN',
                    // What it belongs to. Only compared, never told.
                    owner: {
                        nodes: [idOf(area), idOf(video.element)],
                        domVideoKey: readIdentity().domVideoKey,
                        fullscreen: readFullscreen(area, video.element, null).state
                    },
                    videoRect: { top, left, width, height },
                    videoStyle: readVideoStyle(video.element),
                    candidates: shown.slice(0, MAX_BRANDINGS).map((box) => describeBrandingBox(box, area, video.element)),
                    // A hint for the next step, never a candidate.
                    corners: shown.length ? null : [corner(false, false), corner(true, false), corner(true, true), corner(false, true)]
                };
            });
        }

        const safeText = (value) => (/^[a-z0-9.,%() -]{1,60}$/.test(value ?? '') ? value : 'OTHER');

        function describeBox(element) {
            const { top, left, width, height } = element.getBoundingClientRect();
            const style = window.getComputedStyle(element);
            const sides = (name) => ['Top', 'Right', 'Bottom', 'Left']
                .map((side) => Number.parseFloat(style[name + side]) || 0);
            const tag = element.localName;
            return {
                label: (/^(ytd?|tp-yt)-[a-z-]{1,40}$|^(html|body|div|section|main|video|iframe|span|a|button)$/.test(tag)
                    ? tag : 'other') +
                    (element.id ? `#${LAYOUT_IDS.includes(element.id) ? element.id : 'OTHER_ID'}` : ''),
                rect: [top + window.scrollY, left + window.scrollX, width, height],
                clientWidth: element.clientWidth,
                scrollWidth: element.scrollWidth,
                margin: sides('margin'),
                padding: sides('padding'),
                boxSizing: safeText(style.boxSizing),
                minWidth: safeText(style.minWidth),
                width: safeText(style.width),
                position: safeText(style.position),
                transform: safeText(style.transform),
                overflowX: safeText(style.overflowX)
            };
        }

        // Boxes in the details and the playlist that cut off their content
        // sideways. Text that wraps does not show up here. One reading on request.
        function readClippedRows() {
            return attempt(() => {
                const root = locateRoot().element;
                const all = ['details', 'playlist'].map((name) => find(root, name)).filter(Boolean)
                    .flatMap((scope) => [scope, ...scope.querySelectorAll('*')]);
                const rows = [];
                let truncated = all.length > MAX_CLIPPED_SEARCH;
                for (const element of all.slice(0, MAX_CLIPPED_SEARCH)) {
                    const excess = element.scrollWidth - element.clientWidth;
                    if (!(excess > 1) || !element.clientWidth || !isRendered(element)) continue;
                    const { overflowX, textOverflow } = window.getComputedStyle(element);
                    if (overflowX === 'visible') continue;
                    if (rows.length >= MAX_CLIPPED_ROWS) {
                        truncated = true;
                        break;
                    }
                    const how = ['auto', 'scroll'].includes(overflowX) ? 'SCROLLS'
                        : textOverflow === 'ellipsis' ? 'ELLIPSIS' : 'CUT';
                    rows.push({ label: describeBox(element).label, excess, how });
                }
                return { status: STATUS.MEASURED, truncated, rows };
            });
        }

        // Boxes relevant to horizontal overflow: the containers of the known
        // elements, plus the branches below the app that leave the document
        // width. Never a scan of the whole document.
        function readBoxes() {
            return attempt(() => {
                const root = locateRoot().element;
                if (!root) return { status: STATUS.UNAVAILABLE };
                const { clientWidth, scrollWidth } = document.documentElement;
                const picked = new Set();
                let truncated = false;
                const add = (element) => {
                    if (picked.has(element)) return;
                    if (picked.size >= MAX_BOXES) truncated = true;
                    else picked.add(element);
                };
                for (const known of [root, ...['player', 'details', 'nativeChat', 'playlist'].map((name) => find(root, name))]) {
                    const path = [];
                    for (let node = known; node?.nodeType === 1; node = node.parentNode) path.unshift(node);
                    path.forEach(add);
                }
                const excess = (element) => {
                    const { left, width } = element.getBoundingClientRect();
                    const pageLeft = left + window.scrollX;
                    return Math.max(-pageLeft, pageLeft + width - clientWidth);
                };
                const opaque = new Set([find(root, 'nativeChat'), find(root, 'player')]);
                let level = [first(SELECTORS.app) ?? root];
                for (let depth = 0; level.length && depth < MAX_DEPTH; depth += 1) {
                    const next = level.flatMap((parent) => [...parent.children])
                        .filter((child) => isRendered(child) &&
                            (excess(child) > 1 || child.contains(root) || child === root))
                        .sort((a, b) => excess(b) - excess(a));
                    // The branch that holds the watch root is always followed.
                    const followed = [...new Set([...next.filter((child) => child.contains(root)), ...next.slice(0, 4)])];
                    followed.forEach(add);
                    // A clipping box keeps its content out of the document width.
                    level = followed.filter((child) => picked.has(child) && !opaque.has(child) &&
                        (child.contains(root) || window.getComputedStyle(child).overflowX === 'visible'));
                }
                // Ancestors first, so that a parent index is always known.
                const depthOf = (element) => {
                    let depth = 0;
                    for (let node = element.parentNode; node?.nodeType === 1; node = node.parentNode) depth += 1;
                    return depth;
                };
                const ordered = [...picked].sort((a, b) => depthOf(a) - depthOf(b));
                return {
                    status: STATUS.MEASURED,
                    clientWidth,
                    scrollWidth,
                    truncated,
                    boxes: ordered.map((element) => ({
                        ...describeBox(element),
                        parent: ordered.includes(element.parentNode) ? ordered.indexOf(element.parentNode) : null
                    }))
                };
            });
        }

        // Follows the boxes that reach beyond the document width, or whose
        // content does, from the body down to the last one. One reading on
        // request; capped, and never below the player or the chat.
        function readWidthPath() {
            return walkWidthPath(() => document.documentElement, MAX_PATH_BOXES);
        }

        // The same from the watch column on, for a failed correction: the branch
        // of the details first, then whatever reaches furthest to the right.
        function readColumnPath() {
            return walkWidthPath((root) => locateColumn(root).element, MAX_COLUMN_BOXES);
        }

        function walkWidthPath(findStart, maxBoxes) {
            return attempt(() => {
                const html = document.documentElement;
                const { body } = document;
                const root = locateRoot().element;
                const start = root && findStart(root);
                if (!start) return { status: STATUS.UNAVAILABLE };
                const { clientWidth } = html;
                const opaque = new Set([find(root, 'player'), find(root, 'nativeChat')]);
                const details = find(root, 'details');
                const isKept = (element) => element.contains(root) ||
                    (start !== html && Boolean(details) && element.contains(details));
                const boxes = [];
                let truncated = false;
                const pageRight = (element) => {
                    const { left, width } = element.getBoundingClientRect();
                    return left + window.scrollX + width;
                };
                // Including content that sticks out of the box.
                const reach = (element) => pageRight(element) + Math.max(0, element.scrollWidth - element.clientWidth);
                const isWide = (element) => pageRight(element) - clientWidth > 1 ||
                    element.scrollWidth - element.clientWidth > 1;
                // An element without a box of its own can still have wide children.
                const childrenOf = (element) => [...element.children].flatMap((child) =>
                    (isRendered(child) ? [child]
                        : window.getComputedStyle(child).display === 'contents' ? childrenOf(child) : []));
                const readPseudo = (element) => ['::before', '::after'].flatMap((name) => {
                    const style = window.getComputedStyle(element, name);
                    if (['none', 'normal', '', undefined].includes(style.content)) return [];
                    return [[name.slice(2), style.position, style.width].map(safeText).join(' ')];
                });
                const visit = (element, parent, depth) => {
                    if (boxes.length >= maxBoxes || depth > MAX_PATH_DEPTH) {
                        truncated = true;
                        return;
                    }
                    const index = boxes.length;
                    const box = {
                        ...describeBox(element), parent, scrollLeft: element.scrollLeft, pseudo: readPseudo(element),
                        holdsWatch: element.contains(root), isLast: false
                    };
                    boxes.push(box);
                    if (opaque.has(element)) return;
                    // What a box clips cannot widen the page. For html and body the
                    // browser may apply the value to the viewport instead.
                    const isClipping = element !== html && element !== body && box.overflowX !== 'visible';
                    const next = childrenOf(element)
                        .filter((child) => isKept(child) || (!isClipping && isWide(child)))
                        .sort((a, b) => Number(isKept(b)) - Number(isKept(a)) || reach(b) - reach(a));
                    if (next.length > MAX_PATH_BRANCHES) truncated = true;
                    box.isLast = next.length === 0;
                    next.slice(0, MAX_PATH_BRANCHES).forEach((child) => visit(child, index, depth + 1));
                };
                visit(start, null, 0);
                return { status: STATUS.MEASURED, page: readPage(), scrollX: window.scrollX, truncated, boxes };
            });
        }

        function readTrace(root, fullscreen, stage) {
            const summarize = (scope, name) => attempt(() => {
                const { status, candidates } = locate(scope, SELECTORS[name]);
                return { status, candidates };
            });
            const iframe = find(find(root, 'nativeChat'), 'chatIframe');
            return {
                ...stage,
                fullscreen,
                app: summarize(document, 'app'),
                pageManager: summarize(document, 'pageManager'),
                // Only whether the frame element has focus; its content is not read.
                chatFocused: Boolean(iframe) && document.activeElement === iframe,
                playlist: attempt(() => readPlaylist(find(root, 'playlist'))),
                page: attempt(readPage),
                devicePixelRatio: window.devicePixelRatio
            };
        }

        // Whether what this extension has written to the video is still there.
        function describeFitMarks() {
            const video = find(locateRoot().element, 'video');
            if (!video) return 'NO_VIDEO';
            const hasMarker = video.getAttribute('data-ynv-fullscreen-fit') !== null;
            const hasValues = (video.getAttribute('style') ?? '').includes('--ynv-fit-width');
            return hasMarker && hasValues ? 'COMPLETE' : hasMarker ? 'MARKER_ONLY' : hasValues ? 'VALUES_ONLY' : 'NONE';
        }

        return {
            describeControlBox, readTrace,
            reads: {
                readBoxes, readWidthPath, readColumnPath, readFixedBoxes, readClippedRows, describeControls,
                readChatSpacing, readPageFrame, isChatIframe, describeParts, describeBranding, describeFitMarks
            }
        };
    }

    const api = { createDiagnosticReads };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewAdapterDiagnostics = api;
})(typeof window !== 'undefined' ? window : globalThis);
