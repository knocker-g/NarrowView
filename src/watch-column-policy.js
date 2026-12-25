// Pure rules for keeping the watch column inside the page in portrait. A minimum
// width of the column can be larger than what its container offers; the column
// then sticks out and widens the whole page. The correction lowers that minimum
// to the width that is available, and makes the gutters beside the column
// smaller, because its content can need more room than the original ones leave.
// A narrower column also cuts off more of the line that tells views, date and
// tags. When that would take a part of a link away, the line may break.
// findBlock() holds what must stay true while the correction is applied, and
// reads only things it cannot change. findStartBlock() is what justifies starting.
(function (global) {
    const FEATURE = 'watchColumn';
    const TOLERANCE_PX = 1; // rounding between client sizes and rects
    const REWRITE_PX = 0.5; // smaller differences do not rewrite an applied value
    const PARTS = Object.freeze(['player', 'video', 'details', 'nativeChat', 'playlist']);

    // How much of the original gutters is kept, in order of preference. Which one
    // fits depends on content that changes with the width, so it is measured.
    // 'room': as wide as the content that sticks out of the column needs it.
    const GUTTERS = Object.freeze([
        { name: 'half', left: 0.5, right: 0.5 },
        // For content that reaches into the right gutter on purpose.
        { name: 'half-left', left: 0.5, right: 1 },
        { name: 'half-room', left: 0.5, right: 'room' },
        { name: 'none', left: 0, right: 0 },
        { name: 'room', left: 0, right: 'room' }
    ].map(Object.freeze));
    // hasLines: the info row goes on in the next line. Only planned where a link
    // would be cut off otherwise; if none of them fits, the row stays as it is.
    const SETTINGS = Object.freeze([
        ...GUTTERS.map((setting) => Object.freeze({ ...setting, name: `${setting.name}+lines`, hasLines: true })), ...GUTTERS
    ]);

    const pageLeft = (rect, { scroll }) => rect.left + scroll.x;
    const pageRight = (rect, snapshot) => pageLeft(rect, snapshot) + rect.width;

    // What min-width may be at most with the given gutters. Margins, and padding
    // for a content-box, are taken off once: they are not part of the minimum.
    const getAvailable = ({ column }, { margin, padding } = column) =>
        column.container.width - margin[0] - margin[1] -
        (column.isBorderBox ? 0 : padding[0] + padding[1] + column.border);
    const getUsed = ({ column, elements }) => elements.column.rect.width -
        (column.isBorderBox ? 0 : column.padding[0] + column.padding[1] + column.border);

    const isPortrait = ({ clientViewport: view, column }) =>
        // An on-screen keyboard can make the page wider than high; the screen stays.
        view.width < view.height || column.isScreenPortrait === true;

    function isInside(rect, snapshot) {
        return pageLeft(rect, snapshot) >= -TOLERANCE_PX &&
            pageRight(rect, snapshot) <= snapshot.clientViewport.width + TOLERANCE_PX;
    }

    // Returns a reason code, or null when the correction may stay.
    function findBlock(snapshot) {
        if (!isPortrait(snapshot)) return 'not-portrait';
        if (!snapshot.column.isSingle) return 'not-single-column';
        if (!isInside(snapshot.column.container, snapshot)) return 'container-outside';
        if (!(snapshot.column.container.width > 0)) return 'no-room';
        return null;
    }

    // The page ends where content ends that sticks out of the column: it is passed
    // on to the page, and both the watch page and the document end there.
    function endsWithContent(snapshot) {
        const { overflow, column, watchRoot, scroll } = snapshot;
        if (!(column.contentExcess > 0) || !column.passesOn) return false;
        const watchRight = pageLeft(watchRoot.rect, snapshot) + overflow.watchRoot.scrollWidth;
        return [watchRight, overflow.document.scrollWidth]
            .every((right) => Math.abs(column.contentRight + scroll.x - right) <= TOLERANCE_PX);
    }

    // Such content is part of the same overflow when the column itself reaches
    // beyond the page.
    const isWidenedByContent = (snapshot) => endsWithContent(snapshot) &&
        pageRight(snapshot.elements.column.rect, snapshot) > snapshot.clientViewport.width + TOLERANCE_PX;

    // How much room the content needs to the right of the column's own content
    // box, or 0 when nothing sticks out as far as it can be seen. Rounded up,
    // because the browser rounds the width it is computed from.
    const measureRoom = ({ column }) => (column.contentExcess > 0 && column.passesOn
        ? Math.ceil(column.contentRight - column.innerRight + 0.5) : 0);

    // Returns a reason code, or null when the minimum width of the column is what
    // makes the page too wide.
    function findStartBlock(snapshot) {
        const { overflow, column, elements } = snapshot;
        if (overflow.document.overflowX <= TOLERANCE_PX) return 'no-overflow';
        if (!(column.minWidth > getAvailable(snapshot) + TOLERANCE_PX)) return 'constraint-fits';
        const { rect } = elements.column;
        if (Math.abs(getUsed(snapshot) - column.minWidth) > TOLERANCE_PX) return 'constraint-not-active';
        // Something else reaches further, or the column is not what is measured.
        if (Math.abs(pageRight(rect, snapshot) - overflow.document.scrollWidth) > TOLERANCE_PX &&
            !isWidenedByContent(snapshot)) return 'overflow-elsewhere';
        return null;
    }

    const px = (value) => Math.round(value * 100) / 100;
    const sum = (values) => values.reduce((total, value) => total + value, 0);

    // The gutters of a setting, or null when it does not apply: nothing sticks
    // out, or it would leave the content less than the page itself meant it to have.
    function planGutters(original, setting, room) {
        // A negative margin is not a gutter.
        const reduce = (value, share) => (value > 0 ? px(value * share) : value);
        const isRoom = setting.right === 'room';
        const [margin, padding] = [original.margin, original.padding].map(([left, right]) =>
            [reduce(left, setting.left), isRoom ? right : reduce(right, setting.right)]);
        if (!isRoom) return { margin, padding };
        padding[1] = px(Math.max(0, room - margin[1]));
        const isWithin = sum([...margin, ...padding]) <= sum([...original.margin, ...original.padding]);
        return room > 0 && isWithin ? { margin, padding } : null;
    }

    const readLinks = ({ column: { infoRow } }) => (infoRow?.status === 'MEASURED' ? infoRow.links : []);
    const isLinkCut = (snapshot) => readLinks(snapshot).some(({ isCut }) => isCut);

    // Whether a link would reach beyond the room for it with these gutters. The line
    // starts at the left edge of the column and ends with it.
    function needsLines(snapshot, gutters) {
        const total = ({ margin, padding }) => sum([...margin, ...padding]);
        const inner = getUsed(snapshot) - (snapshot.column.isBorderBox ? sum(snapshot.column.padding) + snapshot.column.border : 0);
        const next = snapshot.column.container.width - total(gutters) - snapshot.column.border;
        return isLinkCut(snapshot) ||
            readLinks(snapshot).some(({ right, limit }) => right + inner - next > limit + TOLERANCE_PX);
    }

    // Everything is computed from the original values, which are kept with the
    // applied ones: gutters that were already reduced are never reduced again.
    // null when the original layout fits by now, or the setting does not apply.
    function plan(snapshot, applied, setting = applied?.setting) {
        const { minWidth, margin, padding } = snapshot.column;
        const original = applied?.original ?? { minWidth, margin, padding };
        if (original.minWidth <= getAvailable(snapshot, original) + TOLERANCE_PX) return null;
        const room = applied?.room ?? measureRoom(snapshot);
        const gutters = planGutters(original, setting, room);
        if (!gutters) return null;
        // Known from the page without the correction. With lines, nothing is cut off.
        const isBreaking = applied?.isBreaking || needsLines(snapshot, gutters);
        if (setting.hasLines && !isBreaking) return null;
        const available = getAvailable(snapshot, gutters);
        const isSame = applied?.setting === setting && Math.abs(applied.min - available) < REWRITE_PX;
        return { setting, original, room, isBreaking, ...gutters, min: isSame ? applied.min : Math.floor(available * 100) / 100 };
    }

    // What sticks out can change with the width of the column. A setting that did
    // not fit shows how much room it takes there.
    const learn = (values, snapshot) => ({ ...values, room: measureRoom(snapshot) || values.room });

    // --- after a failure: what has to change before it is worth another try ---

    // Where controls are, from the left edge of the column on.
    const listMiddles = ({ column: { controls }, elements, scroll }) => Object.fromEntries(Object.entries(controls.places)
        .map(([id, { middle }]) => [id, middle - elements.column.rect.left - scroll.x]));
    const countFrom = (snapshot, from) => {
        const middles = listMiddles(snapshot);
        return snapshot.column.controls.reachable.filter((id) => middles[id] >= from - TOLERANCE_PX).length;
    };

    // Widths that a failure can come from, as they are without the correction. None
    // depends on where the column is: that differs with the width of the screen.
    function listWidths({ overflow, column, elements }, name) {
        if (name !== 'content') return [elements[name]?.rect?.width ?? 0];
        return [
            overflow.document.overflowX, column.contentRight - elements.column.rect.left, overflow.details.scrollWidth ?? 0
        ];
    }

    // before: the page without the correction. snapshot: with a setting that failed.
    function describeFailure(reason, before, snapshot) {
        if (reason !== 'controls-lost') {
            const [kind, name] = reason.split(':');
            return { widths: kind === 'still-wide' || name === 'column' ? 'content' : name ?? null };
        }
        const middles = listMiddles(before);
        return { from: Math.min(...findLostControls(before, snapshot).map((id) => middles[id])) };
    }

    // failures: of all settings. The controls that even the most generous one has
    // put out of reach, and the widths that were too much.
    function describeCause(before, failures) {
        const lost = failures.map(({ from }) => from).filter(Number.isFinite);
        const from = Math.max(...lost);
        const names = [...new Set(failures.map(({ widths }) => widths).filter(Boolean))];
        return {
            controls: lost.length ? { from, count: countFrom(before, from) } : null,
            widths: names.map((name) => [name, listWidths(before, name)])
        };
    }

    // Returns what has become better since the failure, or null. Compared with the
    // last failure, so that going to and fro is no reason to try again.
    function findImprovement(snapshot, { controls, widths }) {
        if (controls && countFrom(snapshot, controls.from) < controls.count) return 'fewer-controls-beyond';
        const isLess = widths.some(([name, values]) => listWidths(snapshot, name)
            .some((value, index) => value < values[index] - TOLERANCE_PX));
        return isLess ? 'less-wide' : null;
    }

    // --- after it was confirmed: what makes another choice necessary ---

    // The controls, from the left edge of the column on, so that moving the column is
    // not a change of them.
    function listPlaces({ column: { controls }, elements, scroll: page }) {
        const origin = elements.column.rect.left + page.x;
        return Object.fromEntries(Object.entries(controls.places).map(([id, { middle, left, right, scroll }]) => [id, {
            middle: middle - origin, left: left - origin, right: right - origin, scroll,
            isReachable: controls.reachable.includes(Number(id))
        }]));
    }

    // What the page was like when the choice was confirmed. unfit: how wide the content
    // was when no setting had room for it and the former one was better than none.
    // beyond: how far out the nearest control is that was out of reach all along.
    function remember(snapshot, unfit = null) {
        const places = listPlaces(snapshot);
        const beyond = Math.min(...Object.values(places)
            .filter(({ isReachable, middle, right }) => !isReachable && middle >= right).map(findDistance));
        return { places, beyond, unfit, isLinkCut: isLinkCut(snapshot) };
    }

    // From the edge that cuts it off, as if nothing were scrolled.
    const findDistance = ({ middle, right, scroll }) => middle + scroll - right;

    // Controls that have come, or are in reach by now, count from now on. The others
    // are still compared with where they were, so that small steps add up. A link that is
    // cut off by now has not been dealt with yet.
    function follow(snapshot, { places, beyond, unfit, isLinkCut: wasCut }) {
        const now = remember(snapshot, unfit);
        const kept = Object.entries(places)
            .filter(([id, { isReachable }]) => isReachable && snapshot.column.controls.places[id]);
        return { ...now, isLinkCut: wasCut, places: { ...now.places, ...Object.fromEntries(kept) }, beyond: Math.min(beyond, now.beyond) };
    }

    // Whether any control cannot be reached now that could be before. Each one is
    // compared with itself, because one can come into reach while another is lost.
    function hasNewlyLost(snapshot, { places, beyond }) {
        const now = listPlaces(snapshot);
        return Object.entries(now).some(([id, place]) => {
            const { middle, left, right, scroll, isReachable } = place;
            const before = places[id];
            if (isReachable || before?.isReachable === false) return false;
            const isCutLeft = middle <= left;
            if (!before) {
                // A new node, which may replace another one: in such a place, or further
                // out, it is no worse.
                return !isCutLeft && findDistance(place) < beyond - TOLERANCE_PX;
            }
            // Scrolled out to the left, by whatever means.
            if (isCutLeft && middle < before.middle - TOLERANCE_PX) return false;
            // Scrolling alone: in reach if it were scrolled as before, and out of reach
            // from here also where it was before.
            const isIn = (at) => at > left && at < right;
            const difference = scroll - before.scroll;
            return !isIn(middle + difference) || isIn(before.middle - difference);
        });
    }

    const describeUnfit = ({ clientViewport, column, elements }) =>
        ({ width: clientViewport.width, content: column.contentRight - elements.column.rect.left });

    // Text before a link has grown. One that was cut off already when the choice was
    // confirmed is no reason: then breaking the line has not worked either. isMinor:
    // without more choices the width stays, because the page fits.
    const findCutLink = (snapshot, memory) => (isLinkCut(snapshot) && !memory.isLinkCut
        ? { trigger: 'link-cut-off', isOurs: true, isMinor: true, reason: 'too-many-choices' } : null);

    // { trigger, isOurs, reason }, or null. isOurs: false when it does not come from the
    // column, or when it is what the former setting was kept for. isKept: it still is.
    function findRecurrence(snapshot, memory, isKept) {
        if (hasNewlyLost(snapshot, memory)) return { trigger: 'controls-out-of-reach', isOurs: true };
        // A cut link must not hide what follows, which decides whether the width may stay.
        if (snapshot.overflow.document.overflowX <= TOLERANCE_PX) return findCutLink(snapshot, memory);
        const isOther = isKept ? isContentInside(snapshot) : !endsWithContent(snapshot);
        if (isOther) return { trigger: 'wide-again', isOurs: false, reason: 'not-from-column' };
        const now = describeUnfit(snapshot);
        // Any change of it: less may have room, and more may be worse than nothing.
        const isKnown = memory.unfit !== null && Object.entries(memory.unfit)
            .every(([name, value]) => Math.abs(now[name] - value) <= TOLERANCE_PX);
        return { trigger: 'wide-again', isOurs: !isKnown, reason: isKnown ? 'no-room-as-before' : null };
    }

    const isContentInside = (snapshot) =>
        snapshot.column.contentRight + snapshot.scroll.x <= snapshot.clientViewport.width + TOLERANCE_PX;

    // The page is still too wide, but nothing of the column reaches out of it. That is no
    // reason to take a correction away that had been fine.
    const isForeignExcess = (failure, snapshot) => failure.startsWith('still-wide') && isContentInside(snapshot);

    // Why a setting that leaves the page too wide must not stay, or null. before: the
    // same page without it. What findFailure() has said comes after everything that is
    // lost or outside, so only the widths are left to compare.
    function findKeepBlock(failure, before, snapshot) {
        if (!failure.startsWith('still-wide')) return failure;
        if (findBlock(before) || before.clientViewport.width !== snapshot.clientViewport.width) return 'not-comparable';
        const gain = (name) => before.overflow[name].overflowX - snapshot.overflow[name].overflowX;
        if (!(gain('document') > TOLERANCE_PX)) return 'not-better:document';
        return gain('watchRoot') >= 0 ? null : 'worse:watchRoot';
    }

    // The values to choose from again: those of the page without the correction. The
    // room is measured with the first setting.
    const renew = ({ column: { minWidth, margin, padding } }) => ({ original: { minWidth, margin, padding } });

    // For diagnosis: what findStartBlock() has compared.
    function describeStart(snapshot) {
        const { overflow, column, elements, watchRoot, scroll, clientViewport } = snapshot;
        const { rect } = elements.column;
        if (!rect || !watchRoot.rect || !column.margin) return null;
        return {
            columnRight: pageRight(rect, snapshot),
            columnExcess: column.contentExcess,
            contentRight: column.contentRight + scroll.x,
            watchRight: pageLeft(watchRoot.rect, snapshot) + overflow.watchRoot.scrollWidth,
            documentRight: overflow.document.scrollWidth,
            client: clientViewport.width,
            passesOn: column.passesOn,
            gutters: [column.margin[0] + column.padding[0], column.margin[1] + column.padding[1]],
            room: measureRoom(snapshot)
        };
    }

    // The marker comes last, so the rule never matches without its values.
    const toOperations = ({ setting, min, margin, padding }) => [
        ...Object.entries({
            min, 'margin-left': margin[0], 'margin-right': margin[1],
            'padding-left': padding[0], 'padding-right': padding[1]
        }).map(([name, value]) => ({
            target: 'column', kind: 'property', name: `--ynv-column-${name}`, value: `${value}px`
        })),
        { target: 'column', kind: 'attribute', name: 'data-ynv-column-fit', value: 'active' },
        ...(setting?.hasLines ? [{ target: 'infoRow', kind: 'attribute', name: 'data-ynv-info-lines', value: 'active' }] : [])
    ];

    const getOutsidePlayer = ({ elements: { player, video } }) => Math.max(0,
        player.rect.left - video.rect.left,
        video.rect.left + video.rect.width - player.rect.left - player.rect.width);

    // Controls whose middle was visible before and is not now.
    const findLostControls = (before, snapshot) => snapshot.column.controls.unreachable
        .filter((id) => before.column.controls.reachable.includes(id));

    // Why the applied correction does not help, or does harm; null when it is fine.
    // Once it has been confirmed, overflow that appears elsewhere is not its fault.
    function findFailure(snapshot, { before, confirmed, values }) {
        const { elements, overflow } = snapshot;
        if (!isInside(elements.column.rect, snapshot)) return 'outside:column';
        for (const name of PARTS) {
            const { status, rect } = elements[name];
            if (status === 'MEASURED' && rect.width > 0 && rect.height > 0 && !isInside(rect, snapshot)) {
                return `outside:${name}`;
            }
        }
        for (const name of ['player', 'video']) {
            if (before.elements[name].rect.width > 0 && !(elements[name].rect.width > 0)) return `collapsed:${name}`;
        }
        const outside = getOutsidePlayer(snapshot);
        if (outside > TOLERANCE_PX && outside > getOutsidePlayer(before) + TOLERANCE_PX) return 'video-outside-player';
        if (confirmed) return null;
        // A control whose middle was visible before must not be out of reach now.
        // Later on, the user may have scrolled it away.
        if (findLostControls(before, snapshot).length) return 'controls-lost';
        // Breaking the line is there to show all of it.
        if (values?.setting?.hasLines && isLinkCut(snapshot)) return 'link-cut-off';
        if (overflow.document.overflowX > TOLERANCE_PX) return 'still-wide:document';
        if (overflow.watchRoot.overflowX > TOLERANCE_PX) return 'still-wide:watchRoot';
        return null;
    }

    // Sizes are rounded, so one pixel is not taken for a failure. It can still be
    // scrolled by that pixel, so a setting without it is better.
    const isExact = ({ overflow }) => !(overflow.document.overflowX > 0) && !(overflow.watchRoot.overflowX > 0);

    // Turning the phone is not a failure of the correction.
    const isOrdinaryPause = (snapshot, block) => block === 'not-portrait';

    // The page still names the previous video. No layout can be the reason.
    const isForeign = (block) => block.startsWith('target-binding:');

    // Only for a snapshot without the correction.
    const describeCondition = ({ clientViewport, column }) =>
        JSON.stringify([clientViewport.width, column.container.width, column.minWidth].map(Math.round));

    // Changes whenever something horizontal has moved. Heights change all the
    // time while a page loads and do not matter here.
    function describeSituation(snapshot) {
        const { identity, clientViewport, column, elements, overflow } = snapshot;
        const box = (rect) => rect && [rect.left, rect.width].map(Math.round);
        return JSON.stringify([
            identity.rootKey, clientViewport.width, clientViewport.height > clientViewport.width,
            overflow.document.scrollWidth, Math.round(column.contentRight + snapshot.scroll.x), box(column.container),
            ...['column', ...PARTS].map((name) => {
                const { status, nodeId, rect } = elements[name] ?? {};
                return [status, nodeId, box(rect)];
            })
        ]);
    }

    // The same for what matters only once it has failed or was confirmed. null when
    // it cannot be read.
    const describeDetail = (snapshot) => (snapshot.elements.column.rect && snapshot.column.controls
        ? JSON.stringify([listWidths(snapshot, 'content'), Object.values(listMiddles(snapshot))]
            .map((list) => list.map(Math.round))) : null);

    const api = {
        FEATURE, PARTS, SETTINGS, findBlock, findStartBlock, describeStart, plan, learn, toOperations, findFailure, isExact, findLostControls,
        describeFailure, describeCause, findImprovement, remember, findRecurrence, follow, describeUnfit, renew,
        isForeignExcess, findKeepBlock,
        isOrdinaryPause, isForeign, describeCondition, describeSituation, describeDetail, getAvailable
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewWatchColumnPolicy = api;
})(typeof window !== 'undefined' ? window : globalThis);
