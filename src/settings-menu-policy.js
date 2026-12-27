// Pure rules for the page's own settings menu where a finger is the main input. The page
// orders it for a mouse at the lower right: quality and speed come last, and a phone held
// upright shows two of nine items. Its items, its levels and what they do are the page's.
//
// menuLook       a background on which the text can be read over any picture
// menuOrder      what is used most comes first (only the first level, never with a keyboard)
// menuColumns    two columns where the player that can be seen is wide enough
// menuSheet      on a phone held upright, or in a player that is too narrow for the menu beside
//                its button: as wide as the player, at its lower edge
// menuOutside    a touch beside the open menu meets its button, and only closes it
// menuClose      the button is a cross while the menu is open, and the menu is beside it
// volumeSlider   a slider of the volume that a finger can hold
//
// Each is a mark on the player, and settings-menu.css does the rest. The marks are there
// before the menu is opened, so the page itself measures and moves what they lead to. None
// says anything about a video, so they stay from one to the next (settled-correction.js).
(function (global) {
    const { findBlock: findTouchBlock } = typeof require === 'function' ? require('./touch-controls-policy.js') : global.YouTubeNarrowViewTouchControlsPolicy;
    const { findRoom, isUpright } = typeof require === 'function' ? require('./player-room.js') : global.YouTubeNarrowViewPlayerRoom;

    const TOLERANCE_PX = 2;
    const REWRITE_PX = 0.5;
    const ITEM_PX = 48;
    const PHONE_WIDTH_PX = 721.98; // as in theatre-chat.css
    // Two columns of 280, 12 at the left, and at the right the button that closes it: 60.
    const TWO_COLUMNS_PX = 632;
    // The first level is up to 414 wide in the languages that were looked at, and ends 60 before
    // the right edge. The page lets it be as wide as the player less 24.
    const BESIDE_BUTTON_PX = 482;
    const AT_LEFT = Object.freeze(['quality', 'speed', 'subtitles', 'audio', 'sleep']); // as in settings-menu.css
    const MENU_ABOVE_BAR_PX = 78; // the lower edge of the menu above that of the bar
    const ABOVE_MENU_PX = 8;
    const ABOVE_SHEET_PX = 48; // the buttons at the upper right, one of which closes it
    // The slider opens below its button, 60 from the upper edge, with 14 above and below it. On the
    // page it ends above the seek bar. In fullscreen the button of the recommendations is in the
    // row above that, in the middle of the player (fullscreen-grid-policy.js): it ends there.
    const SLIDER_PX = Object.freeze({ usual: 96, least: 56, most: 120, page: 60 + 28 + 48, low: 60 + 28 + 48, fullscreen: 60 + 28 + 110 + 48 });

    const right = ({ left, width }) => left + width;
    const bottom = ({ top, height }) => top + height;
    const round = (value) => Math.round(value * 100) / 100;
    const mark = (name, value = 'on') => ({ target: 'player', kind: 'attribute', name: `data-ynv-${name}`, value });
    const property = (name, value) => ({ target: 'player', kind: 'property', name: `--ynv-${name}`, value: `${value}px` });
    const kindOf = ({ fullscreen }) => (fullscreen.state === 'NONE' ? 'page' : 'fullscreen');
    const isOpen = ({ touchControls }) => touchControls.menu?.isOpen === true;

    // The part of the player that is on the screen, whatever is open beside it.
    function findSeen({ clientViewport: view, elements: { player: { rect } } }) {
        const left = Math.max(rect.left, 0);
        return { left, width: Math.min(right(rect), view.width) - left };
    }

    // The first level as it is now, or null: closed, another level, or moving to one. While
    // a keyboard is used it is in the order of the page, which is no failure.
    function findItems(snapshot, isInOwnOrder = true) {
        const { menu, isSetAside } = snapshot.touchControls;
        if (!menu?.isOpen || !menu.items?.length || isSetAside || (isInOwnOrder && menu.isKeyboard)) return null;
        return menu.items;
    }

    // The others follow whatever they are. Without exactly one for the quality nothing can be
    // said about their pictures, and the reverse of the page's order is the better guess.
    function isRecognized(items) {
        const kinds = items.map(({ kind }) => kind).filter(Boolean);
        return kinds.includes('quality') && new Set(kinds).size === kinds.length;
    }

    const isLost = ({ width, height }) => !(width > 0) || height < ITEM_PX - TOLERANCE_PX;

    // In fullscreen too: with a panel below it the player is as low as on the page.
    function findRoomBeside(snapshot) {
        const { clientViewport: view } = snapshot;
        const isPhone = view.width < view.height && view.width <= PHONE_WIDTH_PX;
        if (isPhone && snapshot.fullscreen.state === 'NONE') return null;
        // Anywhere else only where its button is at the top, out of the way of the sheet.
        if (!snapshot.touchControls.places) return 'controls-not-placed';
        return isPhone || findSeen(snapshot).width < BESIDE_BUTTON_PX ? null : 'room-beside-button';
    }

    function findNoColumns(snapshot) {
        const { clientViewport: view } = snapshot;
        if (isUpright(snapshot)) return 'not-landscape';
        return findSeen(snapshot).width < TWO_COLUMNS_PX ? 'no-room' : null;
    }

    // What the page would take is a share of the player. With two columns all of them fit above the bar.
    function planColumns(snapshot, applied) {
        const { player, controlBar } = snapshot.elements;
        const height = round(findRoom(player.rect, controlBar.rect).height - MENU_ABOVE_BAR_PX - ABOVE_MENU_PX);
        const kind = kindOf(snapshot);
        return applied?.kind === kind && Math.abs(applied.height - height) < REWRITE_PX ? applied : { kind, height };
    }

    function planSheet(snapshot, applied) {
        const height = round(snapshot.elements.player.rect.height - ABOVE_SHEET_PX);
        const kind = kindOf(snapshot);
        return applied?.kind === kind && Math.abs(applied.height - height) < REWRITE_PX ? applied : { kind, height };
    }

    function planSlider({ elements: { player, controlBar }, touchControls: { places } }, applied) {
        const { usual, least, most } = SLIDER_PX;
        const room = findRoom(player.rect, controlBar.rect).height - (SLIDER_PX[places] ?? 0);
        const length = places ? round(Math.min(Math.max(room, least), most)) : usual;
        return applied && Math.abs(applied.length - length) < REWRITE_PX ? applied : { length };
    }

    function findOrderFailure(snapshot, { values }) {
        const items = findItems(snapshot);
        if (!items) return null;
        if (items.some(isLost)) return 'item-lost';
        if (values.order !== 'named') return null;
        // Beside each other the two at the top differ in their left edge only.
        const top = Math.min(...items.map((item) => item.top));
        const quality = items.find(({ kind }) => kind === 'quality');
        return quality && quality.top <= top + TOLERANCE_PX ? null : 'not-effective';
    }

    function findColumnsFailure(snapshot) {
        const items = findItems(snapshot);
        if (!items) return null;
        if (!isRecognized(items)) return null; // one column then, by the style sheet itself
        const { box } = snapshot.touchControls.menu;
        const seen = findSeen(snapshot);
        const player = snapshot.elements.player.rect;
        if (box.left < seen.left - TOLERANCE_PX || right(box) > right(seen) + TOLERANCE_PX ||
            box.top < player.top - TOLERANCE_PX) return 'outside-player';
        if (items.some(isLost)) return 'item-lost';
        if (items.some(({ isCut }) => isCut)) return 'text-cut';
        const isAtLeft = ({ kind }) => AT_LEFT.includes(kind);
        if (items.every(isAtLeft)) return null; // nothing for the other column
        const isTwo = Math.max(...items.map(({ left }) => left)) - Math.min(...items.map(({ left }) => left)) > ITEM_PX;
        return isTwo ? null : 'not-effective';
    }

    function findSheetFailure(snapshot) {
        const { menu, isSetAside } = snapshot.touchControls;
        if (!menu?.isOpen || !menu.box || isSetAside) return null;
        const { rect: player } = snapshot.elements.player;
        if (menu.box.top < player.top - TOLERANCE_PX) return 'outside-player';
        const isThere = Math.abs(menu.box.left - player.left) <= TOLERANCE_PX && Math.abs(right(menu.box) - right(player)) <= TOLERANCE_PX &&
            Math.abs(bottom(menu.box) - bottom(player)) <= TOLERANCE_PX;
        return isThere ? null : 'not-effective';
    }

    // Beside the player there is something else: the chat, a panel, the page. And in it there
    // can be buttons of another extension, which have to stay in reach.
    const findOutsideFailure = ({ touchControls: { menu } }) =>
        (menu?.closing?.isOutside ? 'outside-player' : menu?.closing?.isOnOther ? 'covers-another-control' : null);

    function describeSituation({ identity, clientViewport, elements, fullscreen, touchControls }) {
        const box = elements.player?.rect;
        const { isOpen: isShown = false, isKeyboard = false, items = null } = touchControls?.menu ?? {};
        return JSON.stringify([identity.rootKey, clientViewport.width, clientViewport.height, fullscreen.state,
            touchControls?.isTouch ?? null, touchControls?.places ?? null, box && [box.left, box.width, box.height].map(Math.round),
            isShown, isKeyboard, items?.length ?? null]);
    }

    // Never put on an open menu, which has its size already. Taken off at any time: what is
    // left then can be scrolled.
    const describePolicy = (FEATURE, { findMore = () => null, plan = () => ({}), toOperations, findFailure = () => null }) => Object.freeze({
        FEATURE, isStanding: true, isMenu: true,
        findBlock: (snapshot) => findTouchBlock(snapshot) ?? findMore(snapshot),
        findStartBlock: (snapshot) => (isOpen(snapshot) ? 'menu-open' : null),
        isForeign: () => true, isOrdinaryPause: () => true,
        plan, toOperations, findFailure, describeSituation,
        // Not tried again in a player of this size.
        describeCondition: (snapshot) => `${kindOf(snapshot)}|${Math.round(findSeen(snapshot).width)}|${Math.round(snapshot.elements.player.rect.height)}`
    });

    const POLICIES = Object.freeze([
        describePolicy('menuLook', { toOperations: () => [mark('menu-look')] }),
        describePolicy('menuOrder', {
            plan(snapshot, applied = null) {
                const items = findItems(snapshot, false);
                const order = items ? (isRecognized(items) ? 'named' : 'reverse') : applied?.order ?? 'named';
                return applied?.order === order ? applied : { order };
            },
            toOperations: ({ order }) => [mark('menu-order', order)],
            findFailure: findOrderFailure
        }),
        describePolicy('menuColumns', {
            findMore: findNoColumns,
            plan: planColumns,
            toOperations: ({ kind, height }) => [property('menu-columns-height', height), mark('menu-columns', kind)],
            findFailure: findColumnsFailure
        }),
        describePolicy('menuSheet', {
            findMore: findRoomBeside,
            plan: planSheet,
            toOperations: ({ kind, height }) => [property('menu-sheet-height', height), mark('menu-sheet', kind)],
            findFailure: findSheetFailure
        }),
        describePolicy('menuOutside', { toOperations: () => [mark('menu-outside')], findFailure: findOutsideFailure }),
        describePolicy('menuClose', { toOperations: () => [mark('menu-close')] }),
        describePolicy('volumeSlider', {
            plan: planSlider,
            toOperations: ({ length }) => [property('volume-length', length), mark('volume-slider')]
        })
    ]);

    const api = { POLICIES, TWO_COLUMNS_PX, AT_LEFT };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSettingsMenuPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
