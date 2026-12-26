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
        menu: '.ytp-settings-menu'
    });
    const EXIT = 'exit';
    // Items of the menu that are nothing but a speed, and parts that only that menu has.
    const SPEED_PARTS = '.ytp-variable-speed-panel-content, .ytp-speedslider-component, .ytp-variable-speed-panel-slider-container';
    const SPEED = /^\d(?:[.,]\d{1,2})?$/;
    const MIN_SPEEDS = 3;
    const PLAYER_STATES = /^(?:ytp-(?:autohide|autohide-active|hide-controls|fullscreen|big-mode|small-mode|xsmall-width-mode|large-width-mode|delhi-modern|delhi-modern-compact-controls|delhi-horizontal-volume-controls|exp-bottom-control-flexbox|full-bleed-player|fullscreen-grid-active|fullscreen-grid-peeking|grid-scrollable|grid-scrolling|has-fullscreen-quick-actions|settings-shown|menu-shown|native-controls|iv-drawer-open|ad-overlay-open|touch-mode)|(?:playing|paused|ended|buffering|unstarted)-mode|ad-(?:showing|interrupting)|house-brand)$/;
    const EXPANDED = 'ytp-xsmall-width-right-controls-expanded';
    // Names of boxes that every watch page has; any other id is left out.
    const BOX_IDS = Object.freeze([
        'movie_player', 'player', 'player-container', 'player-container-outer', 'player-container-inner', 'player-wide-container',
        'full-bleed-container', 'player-full-bleed-container', 'panels-full-bleed-container', 'single-column-container',
        'columns', 'primary', 'primary-inner', 'secondary', 'secondary-inner', 'below', 'related', 'comments', 'panels',
        'chat', 'chat-container', 'chatframe', 'playlist', 'content', 'page-manager', 'ytd-player', 'container',
        'donation-shelf', 'ticket-shelf', 'offer-module', 'teaser-carousel', 'show-hide-button', 'header', 'cinematics-container'
    ]);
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
        const styleOf = (element) => page.getComputedStyle(element);
        const isRendered = (element) => element.getClientRects().length > 0;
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

        const rectOf = (element) => {
            const { left, top, width, height } = element.getBoundingClientRect();
            return { left, top, right: left + width, bottom: top + height };
        };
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
        function findHiding(element) {
            const causes = [];
            for (const box of outwards(element)) {
                const style = styleOf(box);
                if (style.display === 'none') causes.push(`display@${tokenOf(box)}`);
                else if (style.contentVisibility === 'hidden' && box !== element) causes.push(`content-visibility@${tokenOf(box)}`);
                if (Number.parseFloat(style.opacity) <= SEE_THROUGH) causes.push(`opacity@${tokenOf(box)}`);
            }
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
        function findClipping(element, rect) {
            const cuts = [];
            let visible = { ...rect };
            let { position } = styleOf(element);
            for (const box of outwards(element.parentNode)) {
                const style = styleOf(box);
                const isPlaced = (style.position ?? 'static') !== 'static' || (style.transform ?? 'none') !== 'none';
                if (position === 'fixed' && (style.transform ?? 'none') === 'none') continue;
                if (position === 'absolute' && !isPlaced) continue;
                position = style.position ?? 'static';
                const isRoot = box === document.documentElement || box === document.body;
                const cutsX = [style.overflowX, style.overflowY].some((value) => value && value !== 'visible');
                const isCutting = cutsX || (style.clipPath ?? 'none') !== 'none' || /paint|strict|content/.test(style.contain ?? '');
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

        const topmost = (x, y) => (document.elementsFromPoint(x, y) ?? []).find((element) => !isOwnOverlay(element)) ?? null;

        // The middle, and four points near the corners: Self, Video, Chat, Player, Beyond
        // the view, or Else.
        function hitTest(element, rect, scope) {
            const inset = 0.2;
            const at = (part, from, to) => from + (to - from) * part;
            const points = [[0.5, 0.5], [inset, inset], [1 - inset, inset], [inset, 1 - inset], [1 - inset, 1 - inset]]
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
            const { letters, by } = hitTest(element, rect, scope);
            const inert = findInherited(element, 'pointerEvents', (value) => value === 'none');
            if (inert) return finish(`NO_POINTER:${tokenOf(inert)}`, letters);
            if (letters[0] !== 'S') return finish(`COVERED:${by ?? 'NONE'}`, letters);
            if (letters === 'SSSSS') return finish('OK', letters);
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

        // Whether it is the menu of speeds is found out here; its words stay here.
        function classifyMenu(menu) {
            if (!menu || !isRendered(menu)) return 'CLOSED';
            if ([...menu.querySelectorAll(SPEED_PARTS)].some(isRendered)) return 'SPEED';
            const labels = [...menu.querySelectorAll('.ytp-menuitem-label')].filter(isRendered)
                .map((label) => (label.textContent ?? '').trim());
            if (labels.filter((label) => SPEED.test(label)).length >= MIN_SPEEDS) return 'SPEED';
            return [...menu.querySelectorAll('.ytp-panel-back-button')].some(isRendered) ? 'OTHER_SUBMENU' : 'ROOT';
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

        function read() {
            const [player, chat, playlist, video] = ['player', 'nativeChat', 'playlist', 'video'].map(find);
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
                states: states.map((name) => name.replace(/^ytp-/, '')),
                targets,
                chatFrame: attempt(() => readChatFrame(scope)),
                relation: attempt(() => readRelation(chat, playlist)),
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

        // What is still on the page of what the corrections write: names and how often.
        function readOwnMarks() {
            const marks = {};
            const add = (name) => { marks[name] = (marks[name] ?? 0) + 1; };
            for (const element of document.querySelectorAll('*')) {
                if (isOwnOverlay(element)) continue;
                for (const name of element.getAttributeNames()) if (name.startsWith('data-ynv-')) add(name);
                if (classesOf(element).some((name) => name.startsWith('ynv-'))) add('class');
                if ((element.getAttribute('style') ?? '').includes('--ynv-')) add('values');
            }
            return marks;
        }

        const matchesMedia = (query) => Boolean(page.matchMedia?.(query).matches);
        const readInput = () => ({
            coarse: matchesMedia('(pointer: coarse)'), hover: matchesMedia('(hover: hover)'), touchPoints: page.navigator?.maxTouchPoints ?? null
        });

        return { read, nameOf, readOwnMarks, readInput };
    }

    window.YouTubeNarrowViewControlReads = { CONTROLS, createControlReads };
})(window);
