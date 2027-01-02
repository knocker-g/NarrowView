// Trial build only: where the controls of the player are, whether a finger would reach
// them, and what is in the way. It reads and nothing else: no write, no measurement of
// the runtime, no event. Told are numbers, fixed words and names of classes and boxes of
// the page's own code (tokenOf), never a text, an address or the id of a video.
(function (window) {
    // Code -> where it is looked for within the player. The class names are those of the
    // player's public style sheet of December 2026. One that is not found is told as
    // ABSENT, which can also mean that it has another name by now.
    const CONTROLS = Object.freeze({
        bar: '.ytp-chrome-bottom', top: '.ytp-chrome-top', seek: '.ytp-progress-bar-container',
        play: '.ytp-play-button', next: '.ytp-next-button', prev: '.ytp-prev-button',
        mute: '.ytp-mute-button', volume: '.ytp-volume-area', volumePanel: '.ytp-volume-panel',
        slider: '.ytp-volume-slider', popover: '.ytp-volume-popover', time: '.ytp-time-display',
        subtitles: '.ytp-subtitles-button', settings: '.ytp-settings-button', exit: '.ytp-fullscreen-button',
        expand: '.ytp-expand-right-bottom-section-button', overflow: '.ytp-overflow-button',
        grid: '.ytp-fullscreen-grid', gridOpen: '.ytp-fullscreen-grid-expand-button', gridHint: '.ytp-fullerscreen-edu-button',
        more: '.ytp-more-videos-button', quick: '.ytp-fullscreen-quick-actions', list: '.ytp-playlist-menu-button',
        menu: '.ytp-settings-menu',
        right: '.ytp-right-controls', left: '.ytp-left-controls', size: '.ytp-size-button', autonav: '.ytp-autonav-toggle'
    });
    const EXIT = 'exit';
    // The controls at the right end of the bar, which are lost together.
    const RIGHT = Object.freeze(['right', 'subtitles', 'autonav', 'settings', 'size', 'expand', 'overflow', EXIT]);
    // Five points for what is looked for, and for the others the middle alone.
    const AIMED = Object.freeze([...RIGHT, 'play', 'menu', 'chat']);
    // Items of the menu that are nothing but a speed, and parts that only that menu has.
    const SPEED_PARTS = '.ytp-variable-speed-panel-content, .ytp-speedslider-component, .ytp-variable-speed-panel-slider-container';
    const SPEED = /^\d(?:[.,]\d{1,2})?$/;
    const MIN_SPEEDS = 3;
    const PLAYER_STATES = /^(?:ytp-(?:autohide|autohide-active|hide-controls|fullscreen|big-mode|small-mode|xsmall-width-mode|large-width-mode|delhi-modern|delhi-modern-compact-controls|delhi-horizontal-volume-controls|exp-bottom-control-flexbox|full-bleed-player|fullscreen-grid-active|fullscreen-grid-peeking|grid-scrollable|grid-scrolling|has-fullscreen-quick-actions|settings-shown|menu-shown|native-controls|iv-drawer-open|ad-overlay-open|touch-mode)|(?:playing|paused|ended|buffering|unstarted)-mode|ad-(?:showing|interrupting)|house-brand)$/;
    // What must never lie on each other. The menu may lie on all of them.
    const APART = Object.freeze(['play', 'next', 'prev', 'mute', 'volume', 'popover', 'time', 'subtitles', 'settings', EXIT, 'expand', 'gridOpen', 'seek']);
    const EXPANDED = 'ytp-xsmall-width-right-controls-expanded';
    // Names of boxes that every watch page has; any other id is left out.
    const BOX_IDS = Object.freeze([
        'movie_player', 'player', 'player-container', 'player-container-outer', 'player-container-inner', 'player-wide-container',
        'full-bleed-container', 'player-full-bleed-container', 'panels-full-bleed-container', 'single-column-container',
        'columns', 'primary', 'primary-inner', 'secondary', 'secondary-inner', 'below', 'related', 'comments', 'panels',
        'chat', 'chat-container', 'chatframe', 'playlist', 'content', 'page-manager', 'ytd-player', 'container',
        'donation-shelf', 'ticket-shelf', 'offer-module', 'teaser-carousel', 'show-hide-button', 'header', 'cinematics-container', 'cinematics-full-bleed-container', 'cinematics'
    ]);
    // Everything that src/ puts on an element; a test compares both.
    const OWN_MARKS = Object.freeze([
        'channel-row', 'chat-card', 'chat-fit', 'chat-follow', 'chat-hold', 'chat-lift', 'chat-ring', 'chat-shrink', 'chat-spacer', 'chat-still',
        'column-fit', 'details-card', 'details-split', 'entry-card', 'flat', 'fullscreen-chat', 'fullscreen-playlist', 'fullscreen-panel', 'fullscreen-controls', 'fullscreen-fit',
        'fullscreen-grid', 'touch-controls', 'open-controls', 'button-hints', 'theatre-button', 'expand-button', 'theatre-chat', 'page-order', 'theatre-fit', 'panel-below', 'drag-rest', 'control-places', 'places-narrow', 'panel-buttons', 'seek-across', 'live-bar',
        'menu-look', 'menu-order', 'menu-columns', 'menu-sheet', 'menu-centre', 'menu-outside', 'menu-close', 'volume-slider', 'info-lines', 'landscape-card',
        'landscape-round', 'more', 'title', 'chat-hit', 'chat-hit-base', 'split-base', 'wait-base', 'wait-line', 'wait-text', 'early'
    ].map((name) => `data-ynv-${name}`));
    const OWN_TAGS = /^(?:ytd|yt|tp-yt)-[a-z-]{1,50}$/;
    const PLAIN_TAGS = Object.freeze(['html', 'body', 'div', 'span', 'button', 'a', 'video', 'iframe', 'svg', 'path', 'section', 'img']);
    const PLAYER_CLASS = /^(?:ytp|html5|iv|video)-[a-z-]{1,50}$/;
    const MAX_CHAIN = 16;
    const MAX_UNKNOWN = 12;
    const EPSILON = 0.5;
    const SEE_THROUGH = 0.05;

    const round = (value) => Math.round(value * 10) / 10;
    const attempt = (read, fallback = 'UNREADABLE') => {
        try {
            return read();
        } catch {
            return fallback; // shown as such in the copy
        }
    };

    function createControlReads({ window: page, adapter, selectors, isOwnOverlay = () => false }) {
        const { document } = page;
        const known = new Map(); // code -> { ids, last, swaps } of the elements seen for it
        const ids = new WeakMap();
        let nextId = 1;

        const isElement = (node) => node?.nodeType === 1;
        const classesOf = (element) => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
        // The targets share nearly all of the boxes around them. Within one reading nothing
        // changes, so each box is asked once; afterwards everything is forgotten.
        let facts = null;
        function once(kind, element, ask) {
            if (!facts) return ask(element);
            let known = facts.get(element);
            if (!known) facts.set(element, known = {});
            if (!(kind in known)) known[kind] = ask(element);
            return known[kind];
        }
        function inOneReading(take) {
            if (facts) return take();
            facts = new Map();
            try {
                return take();
            } finally {
                facts = null;
            }
        }
        const styleOf = (element) => once('style', element, (box) => page.getComputedStyle(box));
        const isRendered = (element) => once('rendered', element, (box) => box.getClientRects().length > 0);
        // Also what is there but not shown, or there more than once: the adapter would
        // rather not name it, but here that is what is to be told. The selectors are the
        // same, and so is their order: a later one can be a box around the first.
        const findAll = (name) => {
            const root = adapter.resolve('watchRoot')?.element ?? document;
            const found = selectors[name].map((selector) => [...root.querySelectorAll(selector)]);
            return found.find((all) => all.some(isRendered)) ?? found.find((all) => all.length) ?? [];
        };
        const choose = (all) => all.find(isRendered) ?? all[0] ?? null;
        const find = (name) => choose(findAll(name));

        // What an element may be called in a report.
        function tokenOf(element) {
            if (!isElement(element)) return 'NONE';
            const own = classesOf(element).find((name) => PLAYER_CLASS.test(name));
            if (own) return own;
            const tag = OWN_TAGS.test(element.localName) || PLAIN_TAGS.includes(element.localName) ? element.localName : 'other';
            return BOX_IDS.includes(element.id) ? `${tag}#${element.id}` : tag;
        }

        // From an element outwards, itself included.
        function* outwards(element, last = null) {
            for (let box = element; isElement(box); box = box.parentNode) {
                yield box;
                if (box === last) return;
            }
        }

        const rectOf = (element) => once('rect', element, (box) => {
            const { left, top, width, height } = box.getBoundingClientRect();
            return { left, top, right: left + width, bottom: top + height };
        });
        const compact = ({ left, top, right, bottom }) => [left, top, right - left, bottom - top].map(round);
        const readView = () => {
            const { clientWidth, clientHeight } = document.documentElement;
            return { left: 0, top: 0, right: clientWidth, bottom: clientHeight };
        };
        // How far a box goes beyond another one: top, right, bottom, left.
        function findExcess(box, limit) {
            const excess = [limit.top - box.top, box.right - limit.right, box.bottom - limit.bottom, limit.left - box.left]
                .map((value) => (value > EPSILON ? round(value) : 0));
            return excess.some(Boolean) ? excess : null;
        }
        const middleOf = ({ left, top, right, bottom }) => [(left + right) / 2, (top + bottom) / 2];
        const holds = (box, [x, y]) => x >= box.left && x < box.right && y >= box.top && y < box.bottom;

        // --- why it cannot be seen ---

        // Every box that hides it by itself, from the inside to the outside.
        const listHiding = (element) => once('hiding', element, (box) => {
            const style = styleOf(box);
            return [
                style.display === 'none' && `display@${tokenOf(box)}`,
                style.display !== 'none' && style.contentVisibility === 'hidden' && `content-visibility@${tokenOf(box)}`,
                Number.parseFloat(style.opacity) <= SEE_THROUGH && `opacity@${tokenOf(box)}`
            ].filter(Boolean);
        });
        function findHiding(element) {
            // What an element does to its content does not hide itself.
            const causes = listHiding(element).filter((cause) => !cause.startsWith('content-visibility'));
            for (const box of outwards(element.parentNode)) causes.push(...listHiding(box));
            const invisible = findInherited(element, 'visibility', (value) => ['hidden', 'collapse'].includes(value));
            if (invisible) causes.push(`visibility@${tokenOf(invisible)}`);
            return causes;
        }

        // The outermost box from which an inherited value comes down to the element.
        function findInherited(element, name, accepts) {
            let source = null;
            for (const box of outwards(element)) {
                if (!accepts(styleOf(box)[name])) break;
                source = box;
            }
            return source;
        }

        // The boxes that cut something off it. One that is taken out of the flow is only
        // cut by those it is placed in.
        const describeCutting = (element) => once('cutting', element, (box) => {
            const style = styleOf(box);
            const isMoved = (style.transform ?? 'none') !== 'none';
            return {
                position: style.position ?? 'static', isMoved,
                isPlaced: isMoved || (style.position ?? 'static') !== 'static',
                isCutting: [style.overflowX, style.overflowY].some((value) => value && value !== 'visible') ||
                    (style.clipPath ?? 'none') !== 'none' || /paint|strict|content/.test(style.contain ?? '')
            };
        });
        function findClipping(element, rect) {
            const cuts = [];
            let visible = { ...rect };
            let { position } = describeCutting(element);
            for (const box of outwards(element.parentNode)) {
                const { isMoved, isPlaced, isCutting, ...own } = describeCutting(box);
                if (position === 'fixed' && !isMoved) continue;
                if (position === 'absolute' && !isPlaced) continue;
                ({ position } = own);
                const isRoot = box === document.documentElement || box === document.body;
                if (!isCutting || isRoot) continue; // what is beyond the page is told as outside
                const limit = rectOf(box);
                const excess = findExcess(visible, limit);
                if (!excess) continue;
                cuts.push({ by: tokenOf(box), excess });
                visible = {
                    left: Math.max(visible.left, limit.left), top: Math.max(visible.top, limit.top),
                    right: Math.min(visible.right, limit.right), bottom: Math.min(visible.bottom, limit.bottom)
                };
            }
            return { cuts, visible };
        }

        // --- what a finger would meet ---

        // All that are at a point are listed only when the diagnosis itself is on top.
        function topmost(x, y) {
            const first = document.elementFromPoint(x, y);
            if (!first || !isOwnOverlay(first)) return first;
            return document.elementsFromPoint(x, y).find((element) => !isOwnOverlay(element)) ?? null;
        }

        // The middle, and four points near the corners: Self, Video, Chat, Player, Beyond
        // the view, or Else.
        function hitTest(element, rect, scope, isAimed) {
            const inset = 0.2;
            const at = (part, from, to) => from + (to - from) * part;
            const points = [[0.5, 0.5], [inset, inset], [1 - inset, inset], [inset, 1 - inset], [1 - inset, 1 - inset]].slice(0, isAimed ? 5 : 1)
                .map(([x, y]) => topmost(at(x, rect.left, rect.right), at(y, rect.top, rect.bottom)));
            const letter = (hit) => {
                if (!hit) return 'B';
                if (element.contains(hit)) return 'S';
                if (hit.localName === 'video') return 'V';
                if (scope.chat?.contains(hit)) return 'C';
                return scope.player?.contains(hit) ? 'P' : 'E';
            };
            const letters = points.map(letter);
            const blocking = points.find((_, index) => !['S', 'B'].includes(letters[index]));
            return { letters: letters.join(''), by: blocking ? tokenOf(blocking) : null };
        }

        // --- one element ---

        // Whether styles alone could place it elsewhere, and what they would be up against.
        function describeMove(element) {
            const style = styleOf(element);
            const parent = isElement(element.parentNode) ? styleOf(element.parentNode).display ?? '' : '';
            const way = ['absolute', 'fixed'].includes(style.position) ? 'placed'
                : /flex/.test(parent) ? 'flex' : /grid/.test(parent) ? 'grid' : 'flow';
            // Written by the page into the element: it would have to be overruled each time.
            const written = (element.getAttribute('style') ?? '').split(';').map((rule) => rule.split(':')[0].trim())
                .filter((name) => ['left', 'right', 'top', 'bottom', 'width', 'height', 'transform', 'display', 'order'].includes(name));
            return written.length ? `${way}!${[...new Set(written)].join(',')}` : way;
        }

        function noteElement(code, element) {
            if (!ids.has(element)) ids.set(element, nextId++);
            const id = ids.get(element);
            const seen = known.get(code) ?? { last: id, swaps: 0 };
            if (seen.last !== id) seen.swaps += 1;
            seen.last = id;
            known.set(code, seen);
            return seen.swaps;
        }

        // [verdict, rect, hits, move, more]. The verdict is the first thing that is wrong.
        function describeElement(code, all, scope) {
            const rendered = all.filter(isRendered);
            const element = choose(all);
            if (!element) return ['ABSENT'];
            const swaps = noteElement(code, element);
            const more = {
                ...(all.length > 1 && { count: `${rendered.length}/${all.length}` }),
                ...(swaps && { swaps }),
                ...(element.getAttribute('aria-expanded') !== null && { open: element.getAttribute('aria-expanded') === 'true' }),
                ...((element.getAttribute('disabled') !== null || element.getAttribute('aria-disabled') === 'true') && { disabled: true })
            };
            const row = (verdict, ...rest) => [verdict, ...rest, ...(Object.keys(more).length ? [more] : [])];
            const hiding = findHiding(element);
            if (!isRendered(element)) return row(`HIDDEN:${hiding.join('+') || 'not-rendered'}`, null, '', describeMove(element));
            const rect = rectOf(element);
            const finish = (verdict, letters = '') => row(verdict, compact(rect), letters, describeMove(element));
            const beyondView = findExcess(rect, scope.view);
            const { cuts, visible } = findClipping(element, rect);
            if (cuts.length) more.cuts = cuts.slice(0, 3);
            // The player often ends where the view does.
            if (beyondView && !cuts.some(({ excess }) => String(excess) === String(beyondView))) more.beyondView = beyondView;
            if (hiding.length) return finish(`HIDDEN:${hiding.join('+')}`);
            if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) return finish('NO_SIZE');
            const middle = middleOf(rect);
            if (!holds(scope.view, middle)) return finish('OUTSIDE_VIEW');
            if (!holds(visible, middle)) return finish(`CLIPPED:${cuts.at(-1).by}`);
            const { letters, by } = hitTest(element, rect, scope, AIMED.includes(code));
            const inert = findInherited(element, 'pointerEvents', (value) => value === 'none');
            if (inert) return finish(`NO_POINTER:${tokenOf(inert)}`, letters);
            if (letters[0] !== 'S') return finish(`COVERED:${by ?? 'NONE'}`, letters);
            if (/^S+$/.test(letters)) return finish('OK', letters);
            return finish(by ? `PARTLY:${by}` : 'PARTLY', letters);
        }

        // --- the way from the button to the page ---

        function readChain(element) {
            return [...outwards(element)].slice(0, MAX_CHAIN).map((box) => {
                const style = styleOf(box);
                const words = [
                    style.display === 'none' && 'none', style.visibility === 'hidden' && 'hidden',
                    Number.parseFloat(style.opacity) < 1 && `op${round(Number.parseFloat(style.opacity))}`,
                    style.pointerEvents === 'none' && 'inert',
                    style.overflowX && style.overflowX !== 'visible' && `over-${style.overflowX}`,
                    style.position && style.position !== 'static' && style.position,
                    /flex|grid/.test(style.display ?? '') && style.display,
                    (style.transform ?? 'none') !== 'none' && 'transform', describeMove(box).split('!')[1]
                ].filter(Boolean);
                return `${tokenOf(box)} ${isRendered(box) ? compact(rectOf(box)).join(',') : '-'}${words.length ? ` ${words.join(' ')}` : ''}`;
            });
        }

        // --- the chat and the playlist ---

        const readEdges = (element) => {
            const style = styleOf(element);
            const edge = (name) => ['Top', 'Right', 'Bottom', 'Left'].map((side) => round(Number.parseFloat(style[name.replace('*', side)]) || 0));
            const all = { margin: edge('margin*'), padding: edge('padding*'), border: edge('border*Width') };
            return Object.fromEntries(Object.entries(all).filter(([, values]) => values.some(Boolean)));
        };

        // Where the space around the chat comes from: the gaps, and every box with edges.
        function readChatFrame({ chat, player, view }) {
            if (!chat) return 'ABSENT';
            if (!isRendered(chat)) return `HIDDEN:${findHiding(chat).join('+') || 'not-rendered'}`;
            const frame = rectOf(chat);
            const iframe = [...chat.querySelectorAll('iframe')].find(isRendered);
            const around = [];
            for (const box of outwards(chat)) {
                const edges = readEdges(box);
                if (Object.keys(edges).length) around.push({ box: tokenOf(box), ...edges });
                if (around.length >= 6) break;
            }
            return {
                frame: compact(frame), iframe: iframe ? compact(rectOf(iframe)) : null,
                // Top, right, bottom, left; less than nothing is beyond the view.
                toView: [frame.top - view.top, view.right - frame.right, view.bottom - frame.bottom, frame.left - view.left].map(round),
                fromPlayer: player && isRendered(player) ? round(frame.left - rectOf(player).right) : null,
                radius: styleOf(chat).borderTopLeftRadius ?? null, move: describeMove(chat), around
            };
        }

        // How the chat and the playlist are related, and whether styles could change
        // which one comes first.
        function readRelation(chat, playlist) {
            if (!chat || !playlist) return { relation: chat ? 'ONLY_CHAT' : playlist ? 'ONLY_PLAYLIST' : 'NEITHER' };
            const upwards = [...outwards(chat)];
            const parent = [...outwards(playlist)].find((box) => upwards.includes(box));
            if (!parent) return { relation: 'UNRELATED' };
            if ([chat, playlist].includes(parent)) return { relation: 'NESTED', outer: tokenOf(parent) };
            const { display = '', flexDirection } = styleOf(parent);
            const branches = [chat, playlist].map((element) => [...parent.children].find((child) => child.contains(element)));
            const isOrdered = /flex|grid/.test(display);
            return {
                relation: branches[0] === chat && branches[1] === playlist ? 'SIBLINGS' : 'SAME_PARENT_BOX',
                parent: tokenOf(parent), display, ...(isOrdered && { direction: flexDirection, order: branches.map((box) => styleOf(box).order ?? '0') }),
                // Another display of the parent changes how all of its children are laid out.
                byStyle: isOrdered ? 'ORDER_WORKS' : 'PARENT_IS_NO_FLEX',
                children: [...parent.children].filter(isRendered).slice(0, 12)
                    .map((box) => `${tokenOf(box)}${box === branches[0] ? '=CHAT' : box === branches[1] ? '=LIST' : ''} ${compact(rectOf(box)).join(',')}`)
            };
        }

        // --- all of it ---

        // Pairs of controls that lie on each other as they are shown, with the size of that.
        function findOverlaps(targets, query) {
            const shown = APART.filter((code) => Array.isArray(targets[code]?.[1]) && !/^(?:HIDDEN|NO_SIZE|OUTSIDE|CLIPPED)/.test(targets[code][0]))
                .map((code) => ({ code, element: choose(query(CONTROLS[code])), rect: targets[code][1] }));
            return shown.flatMap((a, index) => shown.slice(index + 1).map((b) => {
                if (a.element.contains(b.element) || b.element.contains(a.element)) return null;
                const [width, height] = [0, 1].map((axis) =>
                    Math.min(a.rect[axis] + a.rect[axis + 2], b.rect[axis] + b.rect[axis + 2]) - Math.max(a.rect[axis], b.rect[axis]));
                return width > 1 && height > 1 ? `${a.code}+${b.code} ${round(width)}x${round(height)}` : null;
            })).filter(Boolean);
        }

        // Whether it is the menu of speeds is found out here; its words stay here.
        function classifyMenu(menu) {
            if (!menu || !isRendered(menu)) return 'CLOSED';
            if ([...menu.querySelectorAll(SPEED_PARTS)].some(isRendered)) return 'SPEED';
            const labels = [...menu.querySelectorAll('.ytp-menuitem-label')].filter(isRendered)
                .map((label) => (label.textContent ?? '').trim());
            if (labels.filter((label) => SPEED.test(label)).length >= MIN_SPEEDS) return 'SPEED';
            return [...menu.querySelectorAll('.ytp-panel-back-button')].some(isRendered) ? 'OTHER_SUBMENU' : 'ROOT';
        }

        // The settings menu as it is: the kind of each item in the page's order, by its class or
        // the beginning of its picture, which is part of the page's own code. No word of it.
        const PICTURE = /^[\w. ,-]{1,18}/;
        const { MENU_CLASSES = {}, MENU_PICTURES = {} } = window.YouTubeNarrowViewAdapter ?? {};
        function nameItem(item) {
            const kind = Object.keys(MENU_CLASSES).find((name) => item.matches(MENU_CLASSES[name]));
            if (kind) return kind;
            const picture = item.querySelector('.ytp-menuitem-icon path')?.getAttribute('d') ?? '';
            return Object.keys(MENU_PICTURES).find((name) => picture.startsWith(MENU_PICTURES[name])) ?? `?${PICTURE.exec(picture)?.[0] ?? 'NO_PICTURE'}`;
        }
        const readSettings = () => inOneReading(readOpenMenu);
        function readOpenMenu() {
            const player = find('player');
            const menu = player?.querySelector(CONTROLS.menu);
            if (!menu || !isRendered(menu)) return null;
            const panels = [...menu.querySelectorAll('.ytp-panel')];
            const panel = panels.at(-1);
            const items = [...(panel?.querySelectorAll('.ytp-menuitem') ?? [])].slice(0, 30);
            const isFirst = !panel?.querySelector('.ytp-panel-header');
            const edge = panel && rectOf(panel);
            const isSeen = (item) => { const box = rectOf(item); return box.top >= edge.top - 1 && box.bottom <= edge.bottom + 1 && box.bottom > box.top; };
            return {
                level: isFirst ? 'FIRST' : 'BELOW', panels: panels.length, box: compact(rectOf(menu)), count: items.length,
                seen: items.map((item, index) => (isSeen(item) ? index : null)).filter((index) => index !== null),
                columns: new Set(items.map((item) => Math.round(rectOf(item).left))).size, height: panel ? [panel.scrollHeight, panel.clientHeight] : null,
                focus: items.indexOf(document.activeElement), isKeyboard: classesOf(player).includes('ytp-probably-keyboard-focus'),
                items: isFirst ? items.map(nameItem) : items.length
            };
        }

        // The button of the settings menu, which is the cross while the menu is open: where it and
        // its picture are, what is at its middle and near its corners, and every box from the
        // picture outwards that could hide it, with the reason. Nothing is judged here.
        const readMenuPhase = () => {
            const player = adapter.resolve('player')?.element;
            const button = player?.querySelector(CONTROLS.settings);
            return button ? { isOpen: button.getAttribute('aria-expanded') === 'true', isHidden: player.matches('.ytp-autohide, .ytp-hide-controls') } : null;
        };
        const readMenuButton = () => inOneReading(readTheMenuButton);
        function readTheMenuButton() {
            const player = find('player');
            const all = [...(player?.querySelectorAll(CONTROLS.settings) ?? [])];
            const button = choose(all);
            if (!button) return { button: 'ABSENT' };
            const swaps = noteElement('settings', button);
            const picture = button.querySelector('svg');
            const path = picture?.querySelector('path');
            const { left, top, right, bottom } = rectOf(button);
            const topmost = (x, y) => {
                const hit = document.elementsFromPoint(x, y).find((candidate) => !isOwnOverlay(candidate));
                return !hit ? 'NONE' : button.contains(hit) ? 'SELF' : nameOf(hit);
            };
            const points = [[(left + right) / 2, (top + bottom) / 2], [left + 8, top + 8], [right - 8, top + 8], [left + 8, bottom - 8], [right - 8, bottom - 8]];
            const reasonsOf = (box) => {
                const style = styleOf(box);
                const { left: from, top: over, right: to, bottom: under } = rectOf(box);
                const isCut = [style.overflowX, style.overflowY].some((value) => value && value !== 'visible') &&
                    (left < from - 1 || right > to + 1 || top < over - 1 || bottom > under + 1);
                return [
                    style.display === 'none' && 'none', style.visibility && style.visibility !== 'visible' && style.visibility,
                    Number.parseFloat(style.opacity) < 1 && `op${round(Number.parseFloat(style.opacity))}`,
                    style.pointerEvents === 'none' && 'no-touch', box.getAttribute('inert') !== null && 'inert', isCut && 'cut',
                    style.clipPath && style.clipPath !== 'none' && 'clip', style.filter && style.filter !== 'none' && 'filter',
                    style.transform && style.transform !== 'none' && 'moved', style.zIndex && style.zIndex !== 'auto' && `z${style.zIndex}`
                ].filter(Boolean).join('+');
            };
            const chain = [...outwards(path ?? picture ?? button)].slice(0, MAX_CHAIN).map((box) => [tokenOf(box), reasonsOf(box)]).filter(([, reasons]) => reasons);
            const styleText = (element, name) => (element ? String(styleOf(element)[name] ?? '?').replace(/\s+/g, ' ').slice(0, 22) : '-');
            return {
                open: button.getAttribute('aria-expanded'), box: compact(rectOf(button)), svg: picture ? compact(rectOf(picture)) : null, path: path ? compact(rectOf(path)) : null,
                count: `${all.filter(isRendered).length}/${all.length}`, ...(swaps && { swaps }),
                looks: [styleText(path, 'd'), styleText(path, 'fill'), styleText(picture, 'colorScheme'), styleText(button, 'color')],
                hits: points.map((point) => topmost(...point)), hiding: chain.map((entry) => entry.join(':')),
                states: classesOf(player).filter((name) => PLAYER_STATES.test(name)).map((name) => name.replace(/^ytp-/, '')).sort().join(' ')
            };
        }

        // Buttons of the player that are in none of the lists above, by class.
        function findUnknown(player) {
            const selectors = Object.values(CONTROLS).join(', ');
            const names = [...player.querySelectorAll('button')]
                .filter((button) => isRendered(button) && !button.matches(selectors))
                .map((button) => [classesOf(button).filter((name) => PLAYER_CLASS.test(name) && name !== 'ytp-button')[0] ?? 'other', button]);
            const first = new Map(names.reverse());
            return [...first].slice(0, MAX_UNKNOWN).map(([name, button]) => `${name} ${compact(rectOf(button)).join(',')}`);
        }

        function classifyChat(chat) {
            if (!chat) return 'NONE';
            if (!isRendered(chat)) return 'HIDDEN';
            if (chat.getAttribute('collapsed') !== null) return 'COLLAPSED';
            return [...chat.querySelectorAll('iframe')].some((frame) => isRendered(frame) && rectOf(frame).bottom - rectOf(frame).top > 1) ? 'OPEN' : 'COLLAPSED';
        }

        // How wide the page has made the bar, and what it can have taken that from. A bar
        // that is wider than the player pushes its right end out of it.
        function readSizes(player, bar, right) {
            const widthOf = (element) => (element && isRendered(element) ? round(rectOf(element).right - rectOf(element).left) : null);
            const written = /(?:^|;)\s*width:\s*([\d.]+)px/.exec(bar?.getAttribute('style') ?? '');
            const agent = page.navigator?.userAgent ?? '';
            return {
                player: widthOf(player), bar: widthOf(bar), barWritten: written ? Number(written[1]) : null, right: widthOf(right),
                inner: [page.innerWidth, page.innerHeight], outer: [page.outerWidth ?? null, page.outerHeight ?? null],
                // The player takes the size of the window instead of its own when both are named.
                agent: ['android', 'chrome'].filter((name) => agent.toLowerCase().includes(name)).join('+') || 'NEITHER'
            };
        }

        // Whether anything is worth another reading: a few classes and one attribute.
        function readSignature() {
            const player = find('player');
            const bar = player?.querySelector(CONTROLS.bar);
            const menu = player?.querySelector(CONTROLS.menu);
            return player ? [classesOf(player).filter((name) => PLAYER_STATES.test(name)).sort().join(' '), bar?.getAttribute('style'), bar && classesOf(bar).includes(EXPANDED),
                Boolean(menu && isRendered(menu)), Boolean(player.querySelector(CONTROLS.volumePanel)?.getBoundingClientRect().width)].join('|') : 'NO_PLAYER';
        }

        const read = () => inOneReading(readAll);
        function readAll() {
            const [player, chat, video] = ['player', 'nativeChat', 'video'].map(find);
            const view = readView();
            const scope = { player, chat, view };
            const states = player ? classesOf(player).filter((name) => PLAYER_STATES.test(name)).sort() : [];
            const query = (selector) => (player ? [...player.querySelectorAll(selector)] : []);
            const [bar] = query(CONTROLS.bar);
            const [menu] = query(CONTROLS.menu);
            const targets = Object.fromEntries(Object.entries(CONTROLS).map(([code, selector]) =>
                [code, attempt(() => describeElement(code, query(selector), scope), ['UNREADABLE'])]));
            for (const [code, name] of [['playlist', 'playlist'], ['chat', 'nativeChat']]) {
                targets[code] = attempt(() => describeElement(code, findAll(name), scope), ['UNREADABLE']);
            }
            const [exit] = query(CONTROLS[EXIT]);
            const [right] = query(CONTROLS.right);
            return {
                fullscreen: adapter.readFullscreenKind(),
                chat: attempt(() => classifyChat(chat)),
                controls: !player ? 'NO_PLAYER' : states.some((name) => ['ytp-autohide', 'ytp-hide-controls'].includes(name)) ? 'HIDDEN' : 'SHOWN',
                menu: attempt(() => classifyMenu(menu)),
                expanded: Boolean(bar && classesOf(bar).includes(EXPANDED)),
                exit: targets[EXIT][0],
                view: [view.right, view.bottom],
                boxes: Object.fromEntries(Object.entries({ player, video }).map(([name, element]) =>
                    [name, element && isRendered(element) ? attempt(() => compact(rectOf(element))) : null])),
                sizes: attempt(() => readSizes(player, bar, right)),
                states: states.map((name) => name.replace(/^ytp-/, '')),
                overlaps: attempt(() => findOverlaps(targets, query), ['UNREADABLE']),
                targets,
                chatFrame: attempt(() => readChatFrame(scope)),
                chain: exit ? attempt(() => readChain(exit), ['UNREADABLE']) : [],
                unknown: player ? attempt(() => findUnknown(player), ['UNREADABLE']) : []
            };
        }

        // Which control something belongs to: the innermost one, or the kind of place.
        function nameOf(target) {
            for (const box of outwards(isElement(target) ? target : null)) {
                const code = Object.keys(CONTROLS).findLast((name) => box.matches(CONTROLS[name]));
                if (code) return code;
            }
            if (!isElement(target)) return 'NONE';
            if (find('nativeChat')?.contains(target)) return 'CHAT';
            return find('player')?.contains(target) ? `PLAYER:${tokenOf(target)}` : 'ELSEWHERE';
        }

        // What is still on the page of what the corrections write: names and how often. They
        // are asked for by name, so that not every element of the page has to be looked at.
        function readOwnMarks() {
            const count = (selector) => document.querySelectorAll(selector).length;
            const marks = [...OWN_MARKS.map((name) => [name.replace('data-ynv-', ''), count(`*[${name}]`)]), ['values', count('*[style*="--ynv-"]')]];
            return Object.fromEntries(marks.filter(([, number]) => number > 0));
        }

        const matchesMedia = (query) => Boolean(page.matchMedia?.(query).matches);
        const readInput = () => ({
            coarse: matchesMedia('(pointer: coarse)'), hover: matchesMedia('(hover: hover)'), touchPoints: page.navigator?.maxTouchPoints ?? null
        });

        // Where the view, the page and the player are, for a swipe that moves them: only a
        // page that scrolls has a number at "doc" or "app", and a browser that shows its own
        // bars has one at "view" or another height.
        const readShift = () => {
            const topOf = (element) => (element ? Math.round(element.getBoundingClientRect().top) : null);
            const { documentElement } = page.document;
            const view = page.visualViewport;
            const player = adapter.resolve('player')?.element;
            // Boxes around the player that are not at the upper edge, or are moved by a transform.
            const moved = [];
            for (let box = player; box?.nodeType === 1; box = box.parentNode) {
                const { transform = 'none', translate = 'none' } = page.getComputedStyle(box);
                const isMoved = [transform, translate].some((value) => value !== 'none');
                if (topOf(box) !== 0 || isMoved) moved.push(`${tokenOf(box)}=${topOf(box)}${isMoved ? '~' : ''}`);
            }
            return [
                `fs:${page.document.fullscreenElement ? 1 : 0}`, `player:${topOf(player)}`, `video:${topOf(player?.querySelector('video'))}`, `bar:${topOf(player?.querySelector('.ytp-progress-bar-container'))}`,
                `doc:${Math.round(documentElement.scrollTop)}`, `app:${attempt(() => Math.round(page.document.querySelector('ytd-app')?.scrollTop ?? 0), '?')}`,
                `view:${view ? [view.offsetTop, view.pageTop, view.height].map(Math.round).join('/') : 'none'}`,
                `heights:${[page.innerHeight, documentElement.clientHeight, page.outerHeight, page.screen?.height].map((value) => value ?? '?').join('/')}`,
                `drag:${attempt(() => { const root = adapter.resolve('watchRoot')?.element; return `${root.matches('.gesture-dragging') ? 'LEFT' : 'none'}/${root.getAttribute('data-ynv-drag-rest') === null ? 'unmarked' : 'marked'}`; }, '?')}`,
                `grid:${/--ytp-grid-scroll-percentage:\s*(-?[\d.]{1,5})/.exec(player?.getAttribute('style') ?? '')?.[1] ?? '-'}`, `moved:${moved.slice(0, 6).join(',') || '-'}`
            ].join(' ');
        };
        // Whether a finger comes down on the seek bar. The strip that is open there is not the bar.
        const isOnSeekBar = (target) => {
            const bar = adapter.resolve('player')?.element?.querySelector('.ytp-progress-bar-container');
            if (!bar?.contains(target) || bar.getAttribute('aria-disabled') === 'true') return false;
            return !bar.querySelector('.ytp-fine-scrubbing')?.contains(target);
        };
        // What the page shows for a finger on its seek bar. The bar is told by how far its middle
        // is from the lower edge of the window, the strip by its height, that of a picture in it
        // as it is seen, and how much of that is below the window. No time is read.
        // The two previews: how large each is drawn, how far it goes beyond what cuts it off, and for
        // the small one how much is between its time and the bar. Neither its picture nor its time.
        const readPreviews = (player, find) => {
            const boxOf = (element) => { const box = element?.getBoundingClientRect(); return box?.width > 0 && box.height > 0 ? box : null; };
            const beyond = (box, edge) => Math.round(Math.max(0, edge.left - box.left, edge.top - box.top, box.left + box.width - edge.left - edge.width, box.top + box.height - edge.top - edge.height));
            const tell = (box, edge) => `${Math.round(box.width)}x${Math.round(box.height)}/${beyond(box, edge)}`;
            const outer = boxOf(player);
            const [largeOne, smallOne] = [find('.ytp-storyboard-framepreview-img'), find('.ytp-tooltip-bg')];
            const [large, small, time, line] = [largeOne, smallOne, find('.ytp-tooltip-progress-bar-pill'), find('.ytp-progress-bar')].map(boxOf);
            const drawn = () => {
                const scale = Number.parseFloat(page.getComputedStyle(largeOne, '::before').scale) || 1;
                const [width, height] = [large.width * scale, large.height * scale];
                return { left: large.left + (large.width - width) / 2, top: large.top + (large.height - height) / 2, width, height };
            };
            const view = { left: 0, top: 0, width: page.innerWidth, height: page.innerHeight };
            const edge = small && page.getComputedStyle(smallOne.parentNode).position === 'fixed' ? view : outer;
            return [
                `large:${large && outer ? tell(drawn(), outer) : 'none'}`, `small:${small && edge ? tell(small, edge) : 'none'}`,
                `gap:${time && line ? Math.round(line.top - time.top - time.height) : '-'}`
            ];
        };
        // What the page can leave behind when the finger has gone, and what becomes of it: which of
        // its own states are still there, whether the main controls are seen and are what a finger
        // meets at their place, and why a swipe from the picture would be none now.
        const LEFT_BEHIND = Object.freeze({
            hover: 'ytp-progress-bar-hover', strip: 'ytp-fine-scrubbing-enable', slide: 'ytp-unified-seek-active', noControls: 'ytp-unified-seek-hide-controls', autohide: 'ytp-autohide'
        });
        const MAIN = Object.freeze({
            settings: '.ytp-settings-button', subtitles: '.ytp-subtitles-button', play: '.ytp-play-button', mute: '.ytp-mute-button', exit: '.ytp-fullscreen-button'
        });
        const isStripOpen = () => Boolean(adapter.resolve('player')?.element?.matches(`.${LEFT_BEHIND.strip}`));
        const readAfterSeek = (player, find) => {
            const seen = Object.entries(MAIN).map(([name, selector]) => [name, find(selector)]).filter(([, element]) => element && isRendered(element)).map(([name, element]) => {
                const opacity = [...outwards(element)].reduce((value, part) => value * Number(styleOf(part).opacity ?? 1), 1);
                const hit = topmost(...middleOf(rectOf(element)));
                return `${name}=${round(opacity)}/${styleOf(element).visibility === 'hidden' ? 'hidden' : 'shown'}/${hit && element.contains(hit) ? 'own' : 'other'}`;
            });
            const left = [find('.ytp-progress-bar-container')?.matches('.ytp-drag') && 'drag',
                ...Object.entries(LEFT_BEHIND).map(([name, className]) => player?.matches(`.${className}`) && name)].filter(Boolean);
            const picture = find('video');
            return [
                `left:${left.join(',') || '-'}`, `seen:${seen.join(',') || '-'}`,
                `swipe:${attempt(() => (picture ? adapter.describeSwipeStart({ target: picture }).block ?? 'free' : 'no-picture'), '?')}`
            ];
        };
        const readSeek = () => {
            const player = adapter.resolve('player')?.element;
            const root = adapter.resolve('watchRoot')?.element;
            const find = (selector) => player?.querySelector(selector) ?? null;
            const heightOf = (element) => (element ? Math.round(element.getBoundingClientRect().height) : null);
            const barBox = find('.ytp-progress-bar-container')?.getBoundingClientRect();
            const panel = root?.querySelector('#panels-full-bleed-container');
            const has = (element, name) => Boolean(element && classesOf(element).includes(name));
            const picture = find('.ytp-fine-scrubbing-thumbnail')?.getBoundingClientRect();
            // How far the page itself wants the bar up and its strip down, whatever becomes of it.
            const wished = (selector) => /translateY\((-?[\d.]{1,6})/.exec(find(selector)?.getAttribute('style') ?? '')?.[1] ?? '-';
            const lineBox = find('.ytp-progress-bar')?.getBoundingClientRect();
            const time = find('.ytp-time-display');
            return [
                `bar:${barBox ? Math.round(page.innerHeight - barBox.top - barBox.height / 2) : null}`, `box:${heightOf(find('.ytp-chrome-bottom'))}`,
                `lifted:${has(player, 'ytp-fullscreen-grid-peeking') ? /--ytp-grid-peek-height:\s*([\d.]{1,6})/.exec(player.getAttribute('style') ?? '')?.[1] ?? '?' : 'no'}`,
                `drag:${has(find('.ytp-progress-bar-container'), 'ytp-drag') ? 1 : 0}`, `strip:${heightOf(find('.ytp-fine-scrubbing-container'))}`,
                `picture:${picture ? `${Math.round(picture.height)}/${Math.max(0, Math.round(picture.top + picture.height - page.innerHeight))}` : 'none'}`,
                `line:${lineBox ? Math.round(page.innerHeight - lineBox.top - lineBox.height / 2) : null}`, `up:${wished('.ytp-progress-bar')}`, `down:${wished('.ytp-fine-scrubbing-container')}`,
                `live:${has(time, 'ytp-live') ? 1 : 0}`, `fixed:${find('.ytp-progress-bar-container')?.getAttribute('aria-disabled') === 'true' ? 1 : 0}`,
                `open:${has(player, 'ytp-fine-scrubbing-enable') ? 1 : 0}`, `big:${has(player, 'ytp-big-mode') ? 1 : 0}`,
                `panel:${panel ? `${Math.round(panel.getBoundingClientRect().width)}/${page.getComputedStyle(panel).opacity}` : 'none'}`, `across:${root?.getAttribute('data-ynv-seek-across') ? 1 : 0}`,
                ...readPreviews(player, find), ...readAfterSeek(player, find)
            ].join(' ');
        };
        // Whether the panel beside the player is seen, not only whether it has a box: what hides or
        // cuts it, what a touch meets, and what is painted on it. A layer that lets touches through
        // is found by no question for a point, so the boxes around the player are gone through.
        const isLayer = ({ position = 'static', zIndex = 'auto', transform = 'none', translate = 'none', opacity = '1', isolation = 'auto', viewTransitionName = 'none' }) => ({
            isPlaced: position !== 'static', isContext: (zIndex !== 'auto' && position !== 'static') || position === 'fixed' || [transform, translate, viewTransitionName].some((value) => value !== 'none') || Number(opacity) < 1 || isolation === 'isolate'
        });
        // The level of a box among the others in an outer one: that of the outermost box on the way
        // that keeps its content together.
        function levelIn(outer, element) {
            let level = -0.5;
            for (const box of outwards(element)) {
                if (box === outer) break;
                const { isPlaced, isContext } = isLayer(styleOf(box));
                if (isContext) level = Number.parseInt(styleOf(box).zIndex, 10) || 0;
                else if (isPlaced && level < 0) level = 0;
            }
            return level;
        }
        function isPaintedOver(other, element) {
            const outer = [...outwards(element)].find((box) => box.contains(other));
            const [above, below] = [levelIn(outer, other), levelIn(outer, element)];
            return above === below ? Boolean(element.compareDocumentPosition(other) & 4) : above > below;
        }
        // Whose the places of the panel are for a finger, at a few of them: the middle alone says
        // nothing of what lies on one side. And what of a finger's moves the page has taken for itself.
        const PLACES = Object.freeze([0.12, 0.5, 0.88]);
        function readReach(box, { left, top, right, bottom }) {
            const hits = PLACES.flatMap((y) => PLACES.map((x) => topmost(left + (right - left) * x, top + (bottom - top) * y)));
            const strange = hits.filter((hit) => !hit || !box.contains(hit));
            return `own:${hits.length - strange.length}/${hits.length}${strange.length ? `=${[...new Set(strange.map(tokenOf))].slice(0, 3).join(',')}` : ''}`;
        }
        function readScrolling(element) {
            const taken = [...outwards(element)].map((part) => styleOf(part).touchAction ?? 'auto').filter((value) => value !== 'auto');
            const list = element.querySelector('#content, #items');
            const room = list ? `${Math.round(list.scrollTop)}/${Math.round(list.scrollHeight - list.clientHeight)}` : '-';
            return [`moves:${[...new Set(taken)].join(',') || 'auto'}`, `scroll:${room}`];
        }
        const readPanel = () => inOneReading(() => {
            const root = adapter.resolve('watchRoot')?.element;
            const box = root?.querySelector('#panels-full-bleed-container');
            if (!box) return 'panel:NO_BOX';
            const shown = [['CHAT', '#chatframe'], ['INFO', 'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]'], ['LIST', '#playlist']]
                .map(([name, selector]) => [name, [...box.querySelectorAll(selector)].find(isRendered)]).find(([, element]) => element);
            const [name, element] = shown ?? ['EMPTY', box];
            const rect = rectOf(element);
            const [x, y] = middleOf(rect);
            const opacity = [...outwards(element)].reduce((value, part) => value * Number(styleOf(part).opacity ?? 1), 1);
            const beside = root.querySelector('#player-full-bleed-container');
            const parts = beside ? [beside, ...beside.children] : [];
            const around = [...new Set([...parts, ...parts.flatMap((part) => [...part.children])])]
                .filter((other) => isRendered(other) && holds(rectOf(other), [x, y]) && Number(styleOf(other).opacity ?? 1) > SEE_THROUGH);
            const listed = (isOver) => around.filter((other) => attempt(() => isPaintedOver(other, element), false) === isOver).map(tokenOf).join(',') || '-';
            const zOf = (selector) => { const part = root.querySelector(selector); return part ? styleOf(part).zIndex ?? 'auto' : 'none'; };
            const player = adapter.resolve('player')?.element;
            const { cuts } = findClipping(element, rect);
            return [
                `panel:${name}`, `box:${compact(rect).map(Math.round).join(',')}`, `opacity:${round(opacity)}`, `hidden:${findHiding(element).join(',') || '-'}`,
                `touch:${styleOf(element).pointerEvents ?? '?'}`, `cut:${cuts.map(({ by, excess }) => `${by}=${excess.join('/')}`).join(',') || '-'}`,
                `hit:${tokenOf(topmost(x, y))}`, readReach(box, rect), ...readScrolling(element), `over:${listed(true)}`, `under:${listed(false)}`, `z:${zOf('#player-full-bleed-container')}/${zOf('#player-container')}/${zOf('#panels-full-bleed-container')}`,
                `strip:${player?.matches('.ytp-fine-scrubbing-enable') ? 1 : 0}`, `drag:${player?.querySelector('.ytp-drag') ? 1 : 0}`, `dark:${root.getAttribute('is-dark-theme') === null ? 0 : 1}`,
                `marks:${OWN_MARKS.filter((mark) => root.getAttribute(mark) !== null).map((mark) => mark.replace('data-ynv-', '')).join(',') || '-'}`
            ].join(' ');
        });
        // By which of its ways the page has found the width of the seek bar. Of the name of
        // the browser only the two words that the page itself looks for.
        const readBarWidth = () => {
            const agent = page.navigator?.userAgent?.toLowerCase() ?? '';
            const player = adapter.resolve('player')?.element;
            return {
                android: agent.includes('android'), chrome: agent.includes('chrome'),
                outer: page.outerWidth, inner: page.innerWidth, player: player?.clientWidth ?? null,
                bar: Math.round(player?.querySelector('.ytp-chrome-bottom')?.getBoundingClientRect().width ?? 0) || null
            };
        };

        // For the reading of the page around the player (layout-reads.js).
        const tools = {
            attempt, inOneReading, find, findAll, tokenOf, outwards, styleOf, rectOf, isRendered, compact, readView, readEdges, readRelation, classifyChat, round
        };
        return { read, readSignature, readSettings, readMenuPhase, readMenuButton, nameOf, readOwnMarks, readInput, readShift, readSeek, readPanel, isOnSeekBar, isStripOpen, readBarWidth, tools };
    }

    window.YouTubeNarrowViewControlReads = { CONTROLS, RIGHT, OWN_MARKS, createControlReads };
})(window);
