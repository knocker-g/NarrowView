// Pure rules for a phone that is held sideways, outside of fullscreen: the
// description and the entry of the closed chat, which the page itself puts side by
// side there, are a card each. src/entry-wait.js uses the same scope.
//
// The rules of the portrait page are not used here, and not changed. Nothing gets
// another size or place. What the page paints itself is left alone when it is clearly
// a card. A translucent face near the colour behind it was not seen on a phone, so it
// gets a solid one with a thin line inside of its edge.
(function (global) {
    const isNode = typeof require === 'function';
    const { createPolicy } = isNode ? require('./watch-details-policy.js') : global.YouTubeNarrowViewWatchDetailsPolicy;
    const { parseColor, contrast, findGround, findSurface, planSurface, isDistinct } = isNode
        ? require('./surface-color.js') : global.YouTubeNarrowViewSurfaceColor;

    const MIN_TABLET_SIDE_PX = 600; // the shorter side of a screen, as Android tells them apart
    const CARD_RADIUS_PX = 8;
    const GAP_PX = 8; // the page itself is seen between two cards
    const CLEAR_CONTRAST = 1.5; // from here on a translucent face needs no line
    const LINE_SHARE = 0.28; // of white or black in the line, from the ground on
    const MIN_INSET_PX = 4; // with less, a round corner would touch the content
    const SURFACES = Object.freeze(['description', 'chatEntry']);
    const ABSENT = Object.freeze(['MISSING', 'NOT_RENDERED']);

    // The screen tells what is held how, and the window that the page is laid out in it.
    // Whether the watch page itself has one column is another question than how the
    // description and the entry lie, which findArrangement() tells.
    function findLandscapeBlock({ clientViewport: view, column }) {
        const { screen } = column;
        if (!screen) return 'screen-unknown';
        if (screen.width <= screen.height || view.width <= view.height) return 'not-landscape';
        if (screen.height >= MIN_TABLET_SIDE_PX) return 'large-screen';
        if (view.width > screen.width + 1) return 'wider-than-screen';
        return column.isSingle ? null : 'not-single-column';
    }

    // Where the entry is, or null when that is not one of the known ways.
    function findArrangement({ elements: { description, chatEntry: entry } }) {
        if (ABSENT.includes(entry.status)) return 'ALONE';
        if (description.status !== 'MEASURED' || entry.status !== 'MEASURED') return null;
        const [a, b] = [description.rect, entry.rect];
        if (b.top - a.top - a.height >= GAP_PX) return 'BELOW'; // the page does so for a long text
        const shared = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
        return b.left - a.left - a.width >= GAP_PX && shared > 0 ? 'BESIDE' : null;
    }

    const findScope = (snapshot) =>
        findLandscapeBlock(snapshot) ?? (findArrangement(snapshot) ? null : 'unknown-arrangement');

    // The page's own face, when it needs nothing from us.
    function isClearCard(face) {
        if (face.radius < CARD_RADIUS_PX) return false;
        if (face.hasShadow || face.border > 0) return true;
        const isSolid = parseColor(face.fill)?.[3] === 1;
        return isDistinct(face) && (isSolid || contrast(findSurface(face), findGround(face)) >= CLEAR_CONTRAST);
    }

    // The line is lighter than a dark ground, and darker than a light one.
    function planLine(face) {
        const ground = findGround(face);
        const [white, black] = [[255, 255, 255], [0, 0, 0]];
        const end = contrast(ground, white) > contrast(ground, black) ? white : black;
        return `rgb(${ground.map((value, index) => Math.round(value + (end[index] - value) * LINE_SHARE)).join(', ')})`;
    }

    // Why a surface must not be painted, or null. This holds for one that is painted
    // already as well: nothing here is changed by the paint.
    function findSafetyBlock(name, { parts }) {
        const face = parts[name];
        if (face?.status !== 'MEASURED') return 'not-there';
        if (name === 'chatEntry' && face.chats !== 1) return 'not-one-chat';
        return face.inset !== null && face.inset >= MIN_INSET_PX ? null : 'no-room';
    }

    // Our own paint makes a card too, but only of the element that has it, and only on
    // the ground it was decided for. On another one (the theme) the face of the page may
    // be another too: it is taken away, measured and decided anew.
    const describeGround = (face) => JSON.stringify(face.behind);
    const findOwn = (name, { elements, parts }, applied) => applied?.surfaces.find(({ nodeId, ground }) =>
        nodeId === elements[name].nodeId && ground === describeGround(parts[name])) ?? null;

    const findSurfaceBlock = (name, snapshot, applied = null) => findSafetyBlock(name, snapshot) ??
        (isClearCard(snapshot.parts[name]) && !findOwn(name, snapshot, applied) ? 'already-card' : null);

    const listSurfaces = (snapshot, applied) =>
        SURFACES.filter((name) => findSurfaceBlock(name, snapshot, applied) === null);

    const landscapeCards = createPolicy({
        feature: 'landscapeCards', part: 'description', reading: 'description', findScope,
        watch: (snapshot) => [
            findArrangement(snapshot), snapshot.elements.chatEntry.nodeId,
            ...SURFACES.map((name) => [findSurfaceBlock(name, snapshot), snapshot.parts[name]?.behind])
        ],
        findStartBlock: (snapshot) => (listSurfaces(snapshot).length ? null : findSurfaceBlock('description', snapshot)),
        plan(snapshot, applied) {
            const names = listSurfaces(snapshot, applied);
            return names.length
                ? {
                    surfaces: names.map((name) => ({
                        name, nodeId: snapshot.elements[name].nodeId, ground: describeGround(snapshot.parts[name]),
                        color: planSurface(snapshot.parts[name]), line: planLine(snapshot.parts[name]),
                        // Decided by the page's own corners, which are not seen any more later.
                        isRounded: findOwn(name, snapshot, applied)?.isRounded ?? snapshot.parts[name].radius < CARD_RADIUS_PX
                    }))
                } : null;
        },
        toOperations: ({ surfaces }) => surfaces.flatMap(({ name: target, color, line, isRounded }) => [
            { target, kind: 'property', name: '--ynv-card-surface', value: color },
            { target, kind: 'property', name: '--ynv-card-line', value: line },
            { target, kind: 'attribute', name: 'data-ynv-landscape-card', value: 'active' },
            ...(isRounded ? [{ target, kind: 'attribute', name: 'data-ynv-landscape-round', value: 'active' }] : [])
        ]),
        findFailure: ({ parts }, { values }) =>
            (values.surfaces.every(({ name }) => {
                const { radius, hasShadow } = parts[name];
                return radius >= CARD_RADIUS_PX && hasShadow && isDistinct(parts[name]);
            }) ? null : 'not-effective')
    });

    const api = { ...landscapeCards, findScope, findLandscapeBlock, findArrangement };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewLandscapeCardsPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
