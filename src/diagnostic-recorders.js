// Bounded recorders for the input, playlist and overflow diagnosis. They work
// on sanitized measurements only. Diagnostic build only.
(function (global) {
    const { analyzeOverflow } = typeof require === 'function'
        ? require('./overflow-analysis.js') : global.YouTubeNarrowViewOverflowAnalysis;
    const { computeVideoContent, computeOverlap } = typeof require === 'function'
        ? require('./video-content.js') : global.YouTubeNarrowViewVideoContent;
    const MAX_CYCLES = 4;
    const MAX_PLAYLIST_ENTRIES = 12;
    const MAX_OVERFLOW_SLOTS = 6;
    // Labels for reading the log, not product thresholds.
    const SHRINK_RATIO = 0.02;
    const KEYBOARD_RATIO = 0.25;

    const round = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);
    const isLandscape = ({ page }) => page.screenWidth > page.screenHeight;
    const orientationOf = (result) => `${result.page.orientation}/${isLandscape(result) ? 'L' : 'P'}`;

    // --- input: what happens to the outer page while the user types ---

    function describeInput(result) {
        const { layoutViewport: layout, visualViewport: visual, scroll, elements, trace } = result;
        const chat = elements.nativeChat.rect;
        const visibleBottom = visual.status === 'MEASURED' ? visual.offsetTop + visual.height : layout.height ?? null;
        return {
            layout: [layout.width ?? null, layout.height ?? null],
            visual: [visual.width ?? null, visual.height ?? null],
            scale: visual.scale ?? null,
            offsetTop: visual.offsetTop ?? null,
            scroll: [scroll.x ?? null, scroll.y ?? null],
            chat,
            iframe: trace.chatIframe.rect,
            player: elements.player.rect,
            video: elements.video.rect,
            // Positive: the chat ends above the visible bottom. Negative: hidden part.
            chatBottomGap: chat && visibleBottom !== null ? round(visibleBottom - (chat[0] + chat[3])) : null,
            chatFocused: trace.chatFocused,
            frame: result.frame
        };
    }

    function createInputLog() {
        let session = null;
        const shownHeight = ({ visual, scale, layout }) =>
            (visual[1] === null ? layout[1] : visual[1] * (scale ?? 1));
        const shrinkOf = (geometry) => 1 - shownHeight(geometry) / shownHeight(session.baseline);

        function inferCause({ smallest }) {
            const { baseline } = session;
            const comparable = Math.abs(smallest.visual[0] - baseline.visual[0]) <= 1 &&
                smallest.scale === baseline.scale;
            if (!comparable) return 'AMBIGUOUS';
            return shrinkOf(smallest) >= KEYBOARD_RATIO ? 'LIKELY_KEYBOARD' : 'POSSIBLY_BROWSER_UI';
        }

        function openCycle(entry) {
            session.cycles.push({
                shrinkStart: entry, shrunk: null, restored: null, smallest: entry, samples: 1
            });
            if (session.cycles.length <= MAX_CYCLES) return;
            // Browser UI jitter must not push out a real keyboard cycle.
            const finished = session.cycles.slice(0, -1);
            const least = finished.reduce((a, b) => (shrinkOf(b.smallest) < shrinkOf(a.smallest) ? b : a));
            session.cycles.splice(session.cycles.indexOf(least), 1);
            session.dropped += 1;
        }

        return {
            start(t) {
                session = {
                    state: 'RECORDING', startedAt: t, stoppedAt: null, baseline: null, cycles: [], dropped: 0,
                    samples: 0, frameChanges: 0, focusSeen: false, latest: null, generation: null, orientation: null
                };
            },
            stop(t) {
                if (session?.state === 'RECORDING') Object.assign(session, { state: 'STOPPED', stoppedAt: t });
            },
            isRecording: () => session?.state === 'RECORDING',
            phase() {
                if (session?.state !== 'RECORDING') return 'IDLE';
                const cycle = session.cycles.at(-1);
                return cycle ? `${session.cycles.length + session.dropped}:${cycle.restored ? 'RESTORED' : 'SHRUNK'}` : 'WAITING';
            },
            add(t, result, source) {
                if (session?.state !== 'RECORDING') return;
                const entry = { t, source, ...describeInput(result) };
                const orientation = orientationOf(result);
                if (!session.baseline) {
                    Object.assign(session, { baseline: entry, latest: entry, generation: result.generation, orientation });
                    return;
                }
                // Another video or orientation has no common baseline.
                const aborted = result.generation !== session.generation ? 'ABORTED_TARGET_CHANGED'
                    : orientation !== session.orientation ? 'ABORTED_ROTATED' : null;
                if (aborted) {
                    Object.assign(session, { state: aborted, stoppedAt: t });
                    return;
                }
                session.samples += 1;
                if (entry.frame !== session.latest.frame) session.frameChanges += 1;
                if (entry.chatFocused) session.focusSeen = true;
                session.latest = entry;
                const cycle = session.cycles.at(-1);
                const isShrunk = shrinkOf(entry) > SHRINK_RATIO;
                if (isShrunk && (!cycle || cycle.restored)) {
                    openCycle(entry);
                } else if (isShrunk) {
                    cycle.shrunk = entry;
                    cycle.samples += 1;
                    if (shrinkOf(entry) > shrinkOf(cycle.smallest)) cycle.smallest = entry;
                } else if (cycle) {
                    cycle.restored = entry;
                    cycle.samples += 1;
                }
            },
            describe() {
                if (!session) return { state: 'NOT_STARTED' };
                const { cycles, orientation, generation, ...rest } = session;
                return {
                    ...rest,
                    viewportShrink: cycles.length ? 'OBSERVED' : 'NOT_OBSERVED',
                    cycles: cycles.map((cycle) => ({
                        inferred: inferCause(cycle),
                        shrinkRatio: round(shrinkOf(cycle.smallest) * 100) / 100,
                        layoutViewportChanged: cycle.smallest.layout[1] !== session.baseline.layout[1],
                        ...cycle
                    }))
                };
            }
        };
    }

    // --- playlist: presence, place and the difference made by opening it ---

    function relate(a, b) {
        if (!a || !b) return 'UNKNOWN';
        if (a[0] >= b[0] + b[3] - 1) return 'BELOW';
        if (a[0] + a[3] <= b[0] + 1) return 'ABOVE';
        if (a[1] >= b[1] + b[2] - 1) return 'RIGHT';
        if (a[1] + a[2] <= b[1] + 1) return 'LEFT';
        return 'OVERLAPPING';
    }

    function describePlaylist(result) {
        const { elements, trace, page } = result;
        const { status, rect } = elements.playlist;
        const details = trace.playlist;
        const states = { MISSING: 'ABSENT', NOT_RENDERED: 'NOT_DISPLAYED', MEASURED: 'SHOWN' };
        let state = states[status] ?? 'UNKNOWN';
        if (state === 'SHOWN' && details.visible === false) state = 'HIDDEN';
        else if (state === 'SHOWN' && (rect[2] === 0 || rect[3] === 0)) state = 'EMPTY_BOX';
        else if (state === 'SHOWN' && details.collapsed) state = 'COLLAPSED';
        return {
            state,
            requested: result.playlistRequested,
            rect,
            widthShare: rect && page.clientWidth ? round((rect[2] / page.clientWidth) * 100) : null,
            heightShare: rect && page.clientHeight ? round((rect[3] / page.clientHeight) * 100) : null,
            toPlayer: relate(rect, elements.player.rect),
            toChat: relate(rect, elements.nativeChat.rect),
            overflowX: details.overflowX,
            fullscreen: result.fullscreen.state,
            chat: result.chatState,
            orientation: orientationOf(result),
            generation: result.generation
        };
    }

    function createPlaylistLog() {
        const entries = [];
        let dropped = 0;
        const situation = ({ state, toPlayer, toChat, orientation, generation, fullscreen, requested }) =>
            [state, toPlayer, toChat, orientation, generation, fullscreen, requested].join('|');

        return {
            state: () => entries.at(-1)?.state ?? 'NONE',
            add(t, result, source) {
                const next = { t, source, samples: 1, ...describePlaylist(result) };
                const last = entries.at(-1);
                if (last && situation(last) === situation(next)) {
                    Object.assign(last, next, { t: last.t, lastT: t, samples: last.samples + 1 });
                    return;
                }
                entries.push(next);
                if (entries.length <= MAX_PLAYLIST_ENTRIES) return;
                // Entries without a playlist say the least.
                const empty = entries.slice(0, -1).findIndex(({ state }) => state === 'ABSENT');
                entries.splice(Math.max(empty, 0), 1);
                dropped += 1;
            },
            describe: () => ({
                observed: entries.some(({ state }) => ['SHOWN', 'COLLAPSED'].includes(state)) ? 'OBSERVED' : 'NOT_OBSERVED',
                dropped,
                entries: entries.map((entry) => ({ ...entry }))
            })
        };
    }

    // --- overflow: one reading per layout condition ---

    function createOverflowLog() {
        const slots = new Map();
        let dropped = 0;
        const conditionOf = (result) => [
            orientationOf(result), `chat:${result.chatState}`, `details:${result.elements.details.status}`
        ].join(' ');

        // Early readings are taken while the page is still being laid out.
        const isOutdated = (slot, page) => !slot || slot.clientWidth !== page.clientWidth ||
            slot.scrollWidth !== page.scrollWidth;

        return {
            // Fullscreen has its own geometry and is not a normal layout.
            isNeeded: (result, source) => result.fullscreen.state === 'NONE' &&
                result.watchRoot.status === 'MEASURED' && result.targetBinding === 'MATCH' &&
                (source !== 'EVENT' || isOutdated(slots.get(conditionOf(result)), result.page)),
            add(t, result, source, reading) {
                const condition = conditionOf(result);
                slots.delete(condition); // re-insert as the newest
                slots.set(condition, { t, source, condition, generation: result.generation, ...reading });
                if (slots.size <= MAX_OVERFLOW_SLOTS) return;
                slots.delete(slots.keys().next().value);
                dropped += 1;
            },
            describe: () => ({
                observed: slots.size ? 'OBSERVED' : 'NOT_OBSERVED',
                dropped,
                slots: [...slots.values()].map((slot) => ({ ...slot, analysis: analyzeOverflow(slot) }))
            })
        };
    }

    // --- opening the closed chat ---

    const MAX_OPENINGS = 8;
    const OPENED_BY_PX = 40; // more height than this is not a mere adjustment
    // An open chat that has not been observed this long after the click, or no click this
    // long after the touch, is told as such. That does not tell why.
    const NO_CLICK_MS = 1000;
    const NOT_OPENED_MS = 3000;
    const UNRELATED = Object.freeze(['OTHER', 'DETAILS']); // not on anything that opens the chat
    const CHAT_CONTROLS = Object.freeze(['TOGGLE', 'ENTRY_CARD', 'ENTRY_BUTTON']);
    // The page can take a touch and its click on two parts of the same control.
    const SAME_TARGET = Object.freeze([['TOGGLE', 'FRAME'], ['ENTRY_CARD', 'ENTRY_BUTTON']]);
    const isSameTarget = (a, b) => a === b || SAME_TARGET.some((group) => group.includes(a) && group.includes(b));

    // Whether the entry told to wait when it was touched, and how many milliseconds were
    // left by the estimate then and at the click. Null without an estimate, less than 0
    // when it was over.
    const describeWait = ({ wait, waitAtClick }) =>
        [wait?.isShown || (!wait && waitAtClick?.isShown) ? 'SHOWN' : 'NOT_SHOWN', wait?.left ?? null, waitAtClick?.left ?? null];

    // How long each step takes after a touch while the chat is closed: the event
    // itself, the state of the frame, its size, the outer box of the iframe and the
    // load event of the iframe. All but the events are known from measurements, so they
    // are up to about a frame late. When the messages can be read is not known.
    // A touch after which no open chat was observed stays, with what else was observed.
    // The words are observations, not causes: a cancelled pointer need not be a scroll,
    // and a click whose default was prevented need not have been stopped, nor by whom is
    // known. Only times, distances and fixed words are kept.
    function createChatOpenLog() {
        const rows = [];
        const counts = {};
        let closed = null; // { height, isCollapsed } while the chat is closed
        let open = null; // the row that is being followed
        let target = null; // what is watched; another video ends the row

        const count = (name) => { counts[name] = (counts[name] ?? 0) + 1; };
        const after = (t) => Math.round(t - open.t);
        const isOpened = (row) => row.frame !== null || row.iframe !== null;

        // The handlers of the page run after the click was noted, so the answer is read
        // at the next occasion, once, and what gives it is let go.
        function readClick() {
            if (!open?.readPrevented) return;
            open.isPrevented = open.readPrevented();
            open.readPrevented = null;
        }

        function end(t) {
            readClick();
            if (open) open.endedAt ??= t;
            open = null;
        }

        function begin(t, { on, at }, inputDelay, { point = null, sinceScroll = null, sinceTouch = null, pointerId = null, wait = null } = {}) {
            end(t);
            open = {
                t: Math.round(t), on, at, inputDelay, click: null, clickOn: null, isCancelled: false,
                collapsed: closed.isCollapsed ? null : 'UNKNOWN', frame: null, iframe: null, load: null,
                baseHeight: closed.height, point, moved: null, sinceScroll, sinceTouch, pointerId, isPrevented: false, readPrevented: null, endedAt: null,
                wait, waitAtClick: null
            };
            rows.push(open);
            if (rows.length <= MAX_OPENINGS) return;
            const unrelated = rows.findIndex((row) => UNRELATED.includes(row.on) && !isOpened(row) && row !== open);
            rows.splice(Math.max(0, unrelated), 1);
        }

        function measureMove(point) {
            if (point && open.point) open.moved = Math.round(Math.hypot(point[0] - open.point[0], point[1] - open.point[1]));
        }

        // What is not known, or was cut short by the next touch, is not a failure.
        function judge(row, now) {
            if (row.clickOn !== null && !row.on.endsWith('_WITHOUT_TOUCH') && !isSameTarget(row.on, row.clickOn)) return 'CLICK_ON_OTHER_TARGET';
            if (isOpened(row)) return 'OPENED';
            if (row.isCancelled) return 'CANCELLED';
            if (row.isPrevented) return 'CLICK_DEFAULT_PREVENTED';
            const waited = (row.endedAt ?? now) - row.t - (row.click ?? 0);
            if (waited >= (row.click === null ? NO_CLICK_MS : NOT_OPENED_MS)) return row.click === null ? 'NO_CLICK' : 'NOT_OPENED';
            return row.endedAt === null ? 'WAITING' : 'INTERRUPTED';
        }

        return {
            // hit: { on, at }, what the event has met and where. inputDelay: how long the
            // page kept it waiting. context: where the finger is, and how long ago the page
            // was scrolled and an earlier touch, anywhere, has ended. A cancelled touch does
            // not tell where it was.
            // pointerId: which click belongs to which touch. isPrevented: tells, after a
            // click, whether its default was prevented.
            tap(t, type, hit, inputDelay, context = {}) {
                if (type === 'pointerdown') {
                    if (!closed) {
                        end(t);
                        if (!UNRELATED.includes(hit.on)) count(`${hit.on}:WHILE_OPEN`);
                        return;
                    }
                    // A touch elsewhere is kept only if it opens the chat after all.
                    if (rows.at(-1)?.on === 'OTHER' && !isOpened(rows.at(-1))) rows.pop();
                    begin(t, hit, inputDelay, context);
                    count(hit.on);
                    return;
                }
                const isOfTouch = [open?.pointerId ?? null, context.pointerId ?? null].includes(null) ||
                    open.pointerId === context.pointerId;
                if (type === 'pointercancel') {
                    // Another finger can be cancelled while this one goes on.
                    if (open?.click === null && isOfTouch) {
                        open.isCancelled = true;
                        count('CANCELLED');
                    }
                    return;
                }
                if (open?.click === null && !open.isCancelled && isOfTouch) {
                    measureMove(context.point);
                    open.click = after(t);
                    open.clickOn = hit.on;
                    open.waitAtClick = context.wait ?? null;
                    open.readPrevented = context.isPrevented ?? null;
                } else if (closed && CHAT_CONTROLS.includes(hit.on)) {
                    // With a keyboard or a screen reader there is no touch before it.
                    begin(t, { on: `${hit.on}_WITHOUT_TOUCH`, at: null }, inputDelay);
                    open.click = 0;
                    open.clickOn = hit.on;
                    open.waitAtClick = context.wait ?? null;
                    open.readPrevented = context.isPrevented ?? null;
                }
            },
            // frame: { height, isCollapsed } or null; isIframeShown: its outer box.
            measured(t, { isClosed, frame, isIframeShown, target: key = null }) {
                if (key !== target) end(t);
                target = key;
                closed = isClosed ? frame ?? { height: 0, isCollapsed: false } : null;
                readClick();
                if (!open) return;
                if (open.collapsed === null && frame && !frame.isCollapsed) open.collapsed = after(t);
                if (open.frame === null && frame && frame.height > open.baseHeight + OPENED_BY_PX) open.frame = after(t);
                if (open.iframe === null && isIframeShown) open.iframe = after(t);
            },
            loaded(t) { if (open?.load === null) open.load = after(t); },
            describe: (now) => (readClick(), {
                columns: ['t', 'on', 'inputDelay', 'click', 'collapsedGone', 'frameGrown', 'iframeBox', 'iframeLoadEvent',
                    'result', 'at', 'moved', 'sinceScroll', 'sinceTouch', 'clickOn', 'wait'],
                counts: { ...counts },
                rows: rows.filter((row) => row.on !== 'OTHER' || isOpened(row) || row.collapsed > 0)
                    .map((row) => [row.t, row.on, row.inputDelay, row.click ?? (row.isCancelled ? 'CANCELLED' : 'NOT_OBSERVED'),
                        ...[row.collapsed, row.frame, row.iframe, row.load].map((value) => value ?? 'NOT_OBSERVED'),
                        judge(row, now), row.at, row.moved, row.sinceScroll, row.sinceTouch, row.clickOn ?? 'NOT_OBSERVED',
                        describeWait(row)])
            })
        };
    }

    // --- a logo of the creator over the picture ---

    const ratio = (value) => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);

    // Links and buttons are told as such. Without any, the use is not known: that is
    // not the same as an ornament.
    const useOf = (clues) => (clues.includes('LINK') ? 'LINK' : clues.includes('BUTTON') ? 'BUTTON' : 'UNKNOWN');

    function describeCandidate({ structure, rect, tapSize, opacity, clues, hits }, picture) {
        const inside = computeOverlap({ status: 'MEASURED', rect }, picture.rect);
        const covered = computeOverlap(picture, rect);
        const place = picture.rect && [
            (rect.left + rect.width / 2 - picture.rect.left) / picture.rect.width,
            (rect.top + rect.height / 2 - picture.rect.top) / picture.rect.height
        ].map((value) => Math.round(value * 100));
        return {
            structure,
            size: [rect.width, rect.height].map(round),
            tapSize: tapSize && tapSize.map(round),
            centre: place, // percent of the picture, from its left and top
            inPicture: ratio(inside.ratio), // share of the logo
            ofPicture: ratio(covered.ratio), // share of the picture
            opacity: ratio(opacity),
            use: useOf(clues),
            clues: [...clues],
            // The middle and four points around it; one word when they agree.
            hits: hits.every((hit) => hit === hits[0]) ? hits[0] : [...hits]
        };
    }

    // The latest reading, and what it belongs to. It is told only while a current
    // measurement confirms the same video, player, fullscreen state and size of the
    // video. The page can be between two measurements when it is taken.
    function createBrandingLog() {
        let latest = null;
        const sizeOf = (rect) => (rect ? [rect.width, rect.height].map(Math.round) : null);
        const keyOf = (generation, { nodes, domVideoKey, fullscreen }, rect) =>
            JSON.stringify([generation, nodes, domVideoKey, fullscreen, sizeOf(rect)]);

        // null when the reading belongs to this measurement.
        function findDoubt(result) {
            if (!result) return { status: 'UNAVAILABLE', reason: 'no-current-measurement' };
            const { targetBinding, identity, fullscreen, elements: { player, video } } = result.snapshot;
            if (targetBinding !== 'MATCH') return { status: 'UNAVAILABLE', reason: `target:${targetBinding}` };
            const owner = { nodes: [player.nodeId, video.nodeId], domVideoKey: identity.domVideoKey, fullscreen: fullscreen.state };
            return latest.key === keyOf(identity.generation, owner, video.rect)
                ? null : { status: 'DISCARDED', reason: 'page-changed' };
        }

        return {
            // when: BEFORE_PANEL or WHILE_OPEN. page: of the lifecycle at this moment.
            record(t, when, reading, { generation, pageState }) {
                const { status, reason, errorType, owner } = reading;
                const base = { t, when };
                if (pageState !== 'WATCH') {
                    latest = { view: { ...base, status: 'OUT_OF_SCOPE', reason: 'not-watch' } };
                    return;
                }
                if (!owner) {
                    latest = { view: { ...base, status, ...(reason && { reason }), ...(errorType && { errorType }) } };
                    return;
                }
                const picture = computeVideoContent(reading.videoRect, reading.videoStyle);
                latest = {
                    key: keyOf(generation, owner, reading.videoRect),
                    view: {
                        ...base,
                        status,
                        fullscreen: owner.fullscreen,
                        controls: reading.controls,
                        counts: reading.counts, // found, not in another part, with a box, visible
                        picture: picture.rect ? sizeOf(picture.rect) : picture.reason,
                        ...(reading.candidates.length && {
                            candidates: reading.candidates.map((candidate) => describeCandidate(candidate, picture))
                        }),
                        ...(reading.corners && { corners: reading.corners })
                    }
                };
            },
            // Between two measurements the reading may still turn out to be right.
            isOutdated: (result) => !latest?.key || Boolean(result && findDoubt(result)),
            describe(result) {
                if (!latest) return { status: 'NOT_OBSERVED' };
                return structuredClone((latest.key && findDoubt(result)) || latest.view);
            }
        };
    }

    // --- another video in fullscreen: what was measured, why, and what came of it ---

    const MAX_TRANSITION_ROWS = 32;
    const MAX_CAUSES = 8;
    const boxOf = (reading) => (reading?.rect
        ? [reading.rect.left, reading.rect.top, reading.rect.width, reading.rect.height].map(Math.round) : reading?.status ?? null);

    // Numbers and fixed words only. ids are compared by the caller and never kept.
    function describeTransitionView({ elements, stage, fullscreen }, { binding, gate, start }) {
        return {
            fs: fullscreen.state ?? 'UNKNOWN',
            id: binding,
            gate,
            start,
            top: stage?.topmost.owner ?? stage?.topmost.status ?? null,
            player: boxOf(elements.player),
            video: boxOf(elements.video),
            chat: boxOf(elements.nativeChat),
            picture: [stage?.video.intrinsicWidth ?? null, stage?.video.intrinsicHeight ?? null]
        };
    }

    // Rows, oldest first: { t, nav } another target, { t, by, n, ...view } a measurement,
    // { t, did } a decision, { t, media } an event of the video. by: what asked for it.
    function createTransitionLog() {
        const rows = [];
        let dropped = 0;
        let causes = [];
        let isFullscreen = false;
        let latest = null; // the view that was measured last
        let navigations = 0;
        let live = null;

        function push(row) {
            rows.push(row);
            if (rows.length <= MAX_TRANSITION_ROWS) return;
            rows.shift();
            dropped += 1;
        }

        const note = (list, name) => (list.includes(name) || list.length >= MAX_CAUSES ? list : [...list, name]);

        return {
            event(name) { causes = note(causes, name); },
            context(t, { navigated, fullscreen }) {
                if (navigated && isFullscreen) {
                    navigations += 1;
                    push({ t, nav: navigations, fs: fullscreen });
                }
                if (navigated) latest = null;
            },
            measured(t, view) {
                const by = causes;
                causes = [];
                const wasFullscreen = isFullscreen;
                isFullscreen = !['NONE', 'UNKNOWN'].includes(view.fs);
                // Leaving is of interest, the page after it is not.
                if (!isFullscreen && !wasFullscreen) return;
                live = null;
                const last = rows.at(-1);
                if (latest && last?.by && JSON.stringify(view) === JSON.stringify(latest)) {
                    Object.assign(last, { until: t, n: last.n + 1, by: by.reduce(note, last.by) });
                    return;
                }
                latest = view;
                push({ t, by, n: 1, ...view });
            },
            decided(t, state, reason) { if (isFullscreen) push({ t, did: `${state}:${reason}` }); },
            media(t, name) { if (isFullscreen) push({ t, media: name }); },
            // What the page is like now, read without a measurement of the runtime, so
            // that looking does not repair what is looked for. detail: fixed words.
            compare(t, view, detail) {
                if (!isFullscreen || !view) return;
                const changed = latest ? Object.keys(view).filter((name) => JSON.stringify(view[name]) !== JSON.stringify(latest[name])) : null;
                live = { t, changedWithoutEvent: changed ?? 'NOTHING_MEASURED', ...detail, ...view };
            },
            describe: () => ({ navigations, dropped, live: live ?? 'NOT_OBSERVED', rows: rows.map((row) => ({ ...row })) })
        };
    }

    const api = { createTransitionLog, describeTransitionView, createInputLog, createPlaylistLog, createOverflowLog, relate, createChatOpenLog, createBrandingLog };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewDiagnosticRecorders = api;
})(typeof window !== 'undefined' ? window : globalThis);
