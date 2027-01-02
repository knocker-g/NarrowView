// Small, always parseable exports built from the sanitized report. When a
// report does not fit, whole items are left out and counted in `omitted`;
// text is never cut. Diagnostic build only.
(function (global) {
    const LIMIT = 8000;
    const KINDS = Object.freeze(['summary', 'fullscreen', 'input', 'playlist', 'width', 'transition']);
    const NOTE = 'A delayed sample is one later reading, not proof of a stable layout.';

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    // reducers: [{ name, take(draft) }], least important first. take() removes
    // one item and returns true, or returns false when nothing is left.
    function fit(draft, reducers, limit) {
        const omitted = {};
        const serialize = () => JSON.stringify({ ...draft, capacityExceeded: Object.keys(omitted).length > 0, omitted });
        let text = serialize();
        while (text.length > limit) {
            const reducer = reducers.find(({ take }) => take(draft));
            if (!reducer) {
                return JSON.stringify({ kind: draft.kind, status: 'NOTHING_FITS', capacityExceeded: true });
            }
            omitted[reducer.name] = (omitted[reducer.name] ?? 0) + 1;
            text = serialize();
        }
        return text;
    }

    const shiftFrom = (select, keep = 0) => (draft) => {
        const list = select(draft);
        if (!Array.isArray(list) || list.length <= keep) return false;
        list.shift();
        return true;
    };

    // Leaves out whole parts, one at a time. What is gone is told by name.
    const dropPart = (select, name) => ({
        name,
        take(draft) {
            const owner = select(draft);
            if (!owner || typeof owner !== 'object' || !(name in owner)) return false;
            delete owner[name];
            return true;
        }
    });

    // --- fullscreen ---

    function compactGeometry(geometry) {
        const { overlap, fit: inside } = geometry;
        return {
            fs: geometry.fullscreen,
            chat: geometry.chat,
            ori: geometry.orientation,
            client: geometry.client,
            inner: geometry.inner,
            visual: geometry.visual,
            scroll: geometry.scroll,
            player: geometry.player,
            video: geometry.videoBox,
            picture: same(geometry.videoContent, geometry.videoBox) ? 'SAME_AS_VIDEO' : geometry.videoContent,
            chatRect: geometry.chatRect,
            overlap: [overlap.videoContent.status, overlap.videoContent.ratio, overlap.topmost],
            outsidePlayer: inside.outsidePlayer,
            fitInPlayer: inside.candidate,
            fitChatOverlap: inside.candidateOverlap
        };
    }

    function compactEntry({ seq, t, kinds, source, samples, first, settled, delayed }) {
        const entry = { seq, t, kinds, source, samples, first: compactGeometry(first) };
        if (delayed) {
            entry.delayed = same(delayed.geometry, first)
                ? 'SAME_AS_FIRST' : compactGeometry(delayed.geometry);
            entry.delayedAfterMs = delayed.after;
            entry.movedSinceFirst = delayed.moved;
        } else {
            entry.delayed = 'NOT_OBSERVED';
        }
        entry.last = same(settled, first) ? 'SAME_AS_FIRST'
            : delayed && same(settled, delayed.geometry) ? 'SAME_AS_DELAYED' : compactGeometry(settled);
        return entry;
    }

    function latestSession(entries) {
        const enter = entries.findLastIndex(({ kinds }) => kinds.includes('FULLSCREEN_ENTER'));
        return enter < 0 ? [] : entries.slice(Math.max(enter - 1, 0));
    }

    const checkKinds = (entries, kind) =>
        (entries.some(({ kinds }) => kinds.includes(kind)) ? 'OBSERVED' : 'NOT_OBSERVED');

    function describeFullscreen(keyEvents) {
        const session = latestSession(keyEvents.entries);
        const inside = session.filter(({ first }) => !['NONE', 'UNKNOWN'].includes(first.fullscreen));
        const isOpen = ({ settled }) => settled.chat === 'OPEN';
        return {
            session,
            observed: {
                enter: checkKinds(session, 'FULLSCREEN_ENTER'),
                chatOpen: inside.some(isOpen) ? 'OBSERVED' : 'NOT_OBSERVED',
                chatClosed: checkKinds(session, 'CHAT_CLOSED'),
                chatReopened: checkKinds(session, 'CHAT_REOPENED'),
                exit: checkKinds(session, 'FULLSCREEN_EXIT'),
                delayedWhileOpen: inside.some((entry) => entry.delayed?.geometry.chat === 'OPEN')
                    ? 'OBSERVED' : 'NOT_OBSERVED'
            },
            restoration: keyEvents.restorations.at(-1) ?? 'NOT_OBSERVED'
        };
    }

    // log: [t, state, reason], oldest first.
    function compactCorrection({ entries, ...rest }) {
        return entries ? { ...rest, log: entries.map(({ t, state, reason }) => [t, state, reason]) } : rest;
    }

    function buildFullscreen(report) {
        const { keyEvents, sampling } = report.history;
        const { session, observed, restoration } = describeFullscreen(keyEvents);
        return {
            draft: {
                status: session.length ? 'OBSERVED' : 'NOT_OBSERVED',
                note: NOTE,
                observed,
                restoration,
                complete: keyEvents.complete,
                dropped: keyEvents.dropped,
                fullscreenEvents: { received: report.events.fullscreenchange, ...keyEvents.fullscreenEvents },
                sampling,
                correction: compactCorrection(report.correction),
                earlierEntries: keyEvents.entries.length - session.length,
                entries: session.map(compactEntry)
            },
            reducers: [
                // Outside fullscreen the last reading matters least.
                ...[({ first }) => first.fs === 'NONE', () => true].map((accepts) => ({
                    name: 'lastSamples',
                    take({ entries }) {
                        const entry = entries.find((item) => typeof item.last === 'object' && accepts(item));
                        if (entry) entry.last = 'OMITTED';
                        return Boolean(entry);
                    }
                })),
                {
                    name: 'firstSamples',
                    take({ entries }) {
                        const entry = entries.find((item) =>
                            typeof item.delayed === 'object' && typeof item.first === 'object');
                        if (entry) entry.first = 'OMITTED';
                        return Boolean(entry);
                    }
                },
                { name: 'oldestCorrections', take: shiftFrom(({ correction }) => correction.log, 8) },
                { name: 'oldestEntries', take: shiftFrom(({ entries }) => entries) }
            ]
        };
    }

    // --- input and playlist ---

    // The chat correction: what it was started from, what came of it, and the
    // situations since then. `before` and `after` are never left out.
    function buildChatFit(report) {
        const { chatStages, chatRuns } = report.history;
        if (!report.chatCorrection?.entries) return { draft: {}, reducers: [] };
        const stages = Object.fromEntries(['before', 'after', 'withdrawn']
            .map((stage) => [stage, chatStages?.[stage] ? { ...chatStages[stage] } : 'NOT_OBSERVED']));
        const values = ['visualHeight', 'offsetTop', 'scrollY', 'playerBottom', 'chatTop', 'chatHeight',
            'chatBottomGap', 'gapBelowPlayer', 'gapAboveChat', 'chatBottomFromTop',
            'playerTop', 'shift', 'playerScale', 'hold', 'bottomEdge'];
        return {
            draft: {
                chatFit: {
                    correction: compactCorrection(report.chatCorrection),
                    // Whether the end of the chat, where its input is, can be seen now.
                    bottomEdge: chatRuns.entries.at(-1)?.last.at(-1) ?? 'NOT_OBSERVED',
                    valueColumns: values,
                    stages,
                    runColumns: ['t', 'applied', 'covered', 'rule', ...values],
                    runsDropped: chatRuns.dropped,
                    // The first and the latest measurement of each situation.
                    runs: chatRuns.entries.flatMap(({ first, last }) => (same(first, last) ? [first] : [first, last]))
                }
            },
            reducers: [
                { name: 'oldestChatCorrections', take: shiftFrom(({ chatFit }) => chatFit.correction.log, 8) },
                { name: 'oldestChatRuns', take: shiftFrom(({ chatFit }) => chatFit.runs, 8) }
            ]
        };
    }

    function buildInput(report) {
        const { input } = report.history;
        const chat = buildChatFit(report);
        if (input.state === 'NOT_STARTED') {
            return { draft: { status: 'NOT_OBSERVED', state: input.state, ...chat.draft }, reducers: chat.reducers };
        }
        const present = (entry, base) => (entry === null ? 'NOT_OBSERVED' : entry === base ? 'SAME_AS_START' : entry);
        return {
            draft: {
                status: input.viewportShrink,
                note: 'inferred is a guess from the size change; a keyboard cannot be detected directly.',
                ...chat.draft,
                ...input,
                baseline: input.baseline ?? 'NOT_OBSERVED',
                latest: input.latest ?? 'NOT_OBSERVED',
                cycles: input.cycles.map(({ smallest, shrinkStart, shrunk, restored, ...cycle }) => ({
                    ...cycle,
                    shrinkStart,
                    shrunk: present(shrunk, shrinkStart),
                    smallestVisual: smallest.visual,
                    restored: present(restored, null)
                }))
            },
            reducers: [
                { name: 'cycles', take: shiftFrom(({ cycles }) => cycles, 1) },
                {
                    name: 'latest',
                    take(draft) {
                        if (typeof draft.latest !== 'object') return false;
                        draft.latest = 'OMITTED';
                        return true;
                    }
                },
                { name: 'cycles', take: shiftFrom(({ cycles }) => cycles) },
                ...chat.reducers
            ]
        };
    }

    function buildPlaylist(report) {
        const { playlist } = report.history;
        return {
            draft: {
                status: playlist.observed,
                requestedByUrl: report.measurement?.playlistRequested ?? 'NOT_OBSERVED',
                dropped: playlist.dropped,
                entries: playlist.entries.map((entry) => ({ ...entry }))
            },
            reducers: [{ name: 'oldestEntries', take: shiftFrom(({ entries }) => entries) }]
        };
    }

    // --- width: the path to whatever is wider than the page ---

    const WIDTH_COLUMNS = Object.freeze(['parent', 'label', 'left', 'width', 'excess', 'excessWithMargin',
        'contentExcess', 'scrollLeft', 'overflowX', 'position', 'marginX', 'paddingX', 'more']);

    function compactWidthBox(box) {
        const more = {
            ...(box.isLast && { last: 1 }),
            ...(box.holdsWatch && { holdsWatch: 1 }),
            ...(box.isTransformed && { transformed: 1 }),
            ...(box.pseudo.length && { pseudo: box.pseudo }),
            ...(!['auto', '0px'].includes(box.minWidth) && { minWidth: box.minWidth }),
            ...(box.boxSizing !== 'border-box' && { boxSizing: box.boxSizing })
        };
        return [...WIDTH_COLUMNS.slice(0, -1).map((name) => box[name]), more];
    }

    const PAGE_COLUMNS = Object.freeze(['slot', 't', 'cause', 'kind', 'correction', 'client', 'inner', 'scrollWidth',
        'scrollX', 'visual', 'screen', 'drawer', 'rail', 'main', 'header', 'headerEnd', 'isWatchShown', 'markers']);

    // The home page and the watch page after it, side by side. Empty unless a
    // trial build has recorded pages.
    function describePages(pages = {}) {
        const slots = Object.keys(pages);
        if (!slots.length) return {};
        const rows = slots.map((slot) => PAGE_COLUMNS.map((name) => (name === 'slot' ? slot
            : pages[slot][name] ?? (pages[slot].status === 'MEASURED' ? 'UNKNOWN' : pages[slot].status))));
        return {
            pages: {
                // A full navigation starts over, and what was read before it is gone.
                home: pages.homeBefore ? 'OBSERVED' : 'NOT_OBSERVED_IN_THIS_DOCUMENT',
                columns: PAGE_COLUMNS,
                rows
            }
        };
    }

    function buildWidth(report) {
        const { widthPath, columnStages, startCheck, lostControls, rechecks } = report.history;
        const correction = compactCorrection(report.columnCorrection);
        const stages = Object.fromEntries(['before', 'after', 'withdrawn']
            .map((stage) => [stage, columnStages?.[stage] ? { ...columnStages[stage] } : 'NOT_OBSERVED']));
        // A failed correction: the path is the one that was there just before it
        // was withdrawn, unlike `boxes`, which are read when copying.
        const { path } = stages.after;
        if (Array.isArray(path)) stages.after.path = path.map(compactWidthBox);
        // Never left out, except for the end of the path: what the reading is for.
        const column = {
            ...describePages(report.history.pages),
            correction,
            startCheck: startCheck ?? 'NOT_OBSERVED',
            attemptColumns: ['t', 'setting', 'verdict', 'scrollWidth', 'detailsExcess', 'column', 'controls', 'gutters'],
            attempts: columnStages?.attempts ?? [],
            // Why it was chosen again. excess: of the page then, and once it had ended.
            ...(rechecks && {
                recheckColumns: ['t', 'trigger', 'previous', 'excess', 'columnExcess', 'endedAt', 'result', 'excessAfter'],
                recheckCounts: rechecks.counts,
                rechecks: rechecks.rows
            }),
            // Which controls a setting has put out of reach. The number is only that of
            // this list, not anything of the page.
            ...(lostControls && {
                lostControls: {
                    ...(lostControls.isEarlier && { isEarlier: true }),
                    placeColumns: ['left', 'right', 'middle', 'limitLeft', 'limitRight'],
                    controls: lostControls.controls.map(({ id, ...control }, number) => ({ number, ...control })),
                    moveColumns: ['number', 'setting', 'left', 'right', 'middle', 'limitLeft', 'limitRight', 'reason', 'cutBy', 'use'],
                    moves: lostControls.moves,
                    others: lostControls.others ?? 0
                }
            }),
            ...(path && { pathColumns: WIDTH_COLUMNS }),
            stages
        };
        const popPath = { name: 'lastPathBoxes', take: ({ stages: { after } }) =>
            Array.isArray(after.path) && after.path.length > 1 && Boolean(after.path.pop()) };
        if (!widthPath) return { draft: { status: 'NOT_OBSERVED', ...column }, reducers: [popPath] };
        const { boxes, ...rest } = widthPath;
        return {
            draft: {
                note: 'Boxes on the way to the overflow as it is now. The cause is not confirmed.',
                ...column,
                ...rest,
                ...(boxes && { columns: WIDTH_COLUMNS, boxes: boxes.map(compactWidthBox) })
            },
            // The branch that holds the watch page comes first and is kept longest.
            reducers: [
                { name: 'oldestCorrections', take: shiftFrom((draft) => draft.correction.log, 8) },
                {
                    name: 'lastBoxes',
                    take({ boxes: list = [] }) { return list.length > 1 && Boolean(list.pop()); }
                },
                popPath
            ]
        };
    }

    // --- summary ---

    function describeOverflowSlot({ condition, source, t, status, boxes, analysis }) {
        const { candidates, first, innermostOverflowing, ...rest } = analysis;
        const detail = (index) => {
            if (index === null || index === undefined) return null;
            const { parent, ...box } = boxes[index];
            return { ...box, parent: parent === null ? null : boxes[parent].label };
        };
        return {
            condition, source, t, status, ...rest,
            firstCandidate: detail(first),
            firstCandidateParent: first === null ? null : detail(boxes[first].parent),
            innermostOverflowing: innermostOverflowing === first ? 'SAME_AS_FIRST' : detail(innermostOverflowing),
            candidates: candidates.map(({ box, excess, evidence, explainsDocument, cause }) => ({
                label: boxes[box].label, excess: [excess.left, excess.right].map((value) => Math.round(value * 10) / 10),
                evidence, explainsDocument, cause
            }))
        };
    }

    function buildSummary(report) {
        const { measurement: m, history, runtime, navigation, events, failures } = report;
        const { session, observed, restoration } = describeFullscreen(history.keyEvents);
        const absent = (value) => value ?? 'NOT_OBSERVED';
        const { slots, ...overflow } = history.overflow;
        const { details } = history;
        const { input, playlist } = history;
        return {
            draft: {
                stopPoint: report.stopPoint,
                findings: report.findings.map(({ code, at }) => (at ? `${code}@${at}` : code)),
                // Never left out, except for what was decided earlier.
                ...(details && {
                    details: {
                        log: Object.fromEntries(Object.entries(details.log).map(([name, log]) => [name, [...log]])),
                        chatOpen: details.chatOpen,
                        ...(details.wait && { wait: details.wait }),
                        // A copy: parts left out here must stay in the report.
                        view: details.view ? { ...details.view } : 'NOT_OBSERVED'
                    }
                }),
                // Small, and what the copy is for: never left out.
                ...(history.branding && { branding: history.branding }),
                runtime,
                navigation,
                events: Object.fromEntries(Object.entries(events).filter(([, count]) => count > 0)),
                failures,
                measurementState: report.measurementState,
                current: m ? {
                    targetBinding: m.targetBinding,
                    chat: m.chatState,
                    fullscreen: m.fullscreen.state,
                    layoutViewport: [m.layoutViewport.width, m.layoutViewport.height].map(absent),
                    visualViewport: m.visualViewport,
                    page: m.page,
                    devicePixelRatio: m.trace.devicePixelRatio,
                    scroll: m.scroll,
                    overflowX: Object.fromEntries(Object.entries(m.overflow)
                        .map(([name, reading]) => [name, reading.overflowX ?? reading.status])),
                    elements: Object.fromEntries([['watchRoot', m.watchRoot], ...Object.entries(m.elements)]
                        .map(([name, { status, rect }]) => [name, rect ?? status])),
                    capabilities: Object.fromEntries(Object.entries(m.capabilities)
                        .map(([name, { state }]) => [name, state]))
                } : 'NOT_OBSERVED',
                overflow: { ...overflow, slots: slots.map(describeOverflowSlot) },
                fullscreen: {
                    status: session.length ? 'OBSERVED' : 'NOT_OBSERVED',
                    observed,
                    restoration,
                    complete: history.keyEvents.complete,
                    timeline: session.map(({ seq, kinds, delayed, settled }) => ({
                        seq, kinds, chat: settled.chat,
                        overlap: settled.overlap.videoContent.ratio,
                        delayedOverlap: delayed ? delayed.geometry.overlap.videoContent.ratio : 'NOT_OBSERVED'
                    }))
                },
                input: {
                    state: input.state,
                    viewportShrink: input.viewportShrink ?? 'NOT_OBSERVED',
                    inferred: input.cycles?.map(({ inferred }) => inferred) ?? []
                },
                playlist: {
                    status: playlist.observed,
                    states: [...new Set(playlist.entries.map(({ state, toPlayer }) => `${state}:${toPlayer}`))]
                },
                frames: report.frames,
                sampling: history.sampling,
                policy: report.policy.state,
                correction: { ...compactCorrection(report.correction), log: undefined },
                columnCorrection: { ...compactCorrection(report.columnCorrection), log: undefined },
                chatCorrection: { ...compactCorrection(report.chatCorrection), log: undefined },
                mutation: report.mutation.state
            },
            reducers: [
                { name: 'overflowSlots', take: shiftFrom(({ overflow: { slots: list } = {} }) => list, 2) },
                { name: 'fullscreenTimeline', take: shiftFrom(({ fullscreen: { timeline } = {} }) => timeline, 4) },
                {
                    name: 'overflowCandidates',
                    take({ overflow: { slots: list = [] } = {} }) {
                        const slot = list.find(({ candidates }) => candidates.length > 2);
                        slot?.candidates.pop();
                        return Boolean(slot);
                    }
                },
                { name: 'overflowSlots', take: shiftFrom(({ overflow: { slots: list } = {} }) => list) },
                { name: 'fullscreenTimeline', take: shiftFrom(({ fullscreen: { timeline } = {} }) => timeline) },
                {
                    name: 'oldestDetailsDecisions',
                    take: shiftFrom(({ details: { log = {} } = {} }) => Object.values(log).find((list) => list.length > 1))
                },
                // The touches and the structure of the entry are what the copy is for: they
                // stay, whatever else has to go.
                ...['chatChildren', 'boxes', 'readings'].map((name) => dropPart(({ details }) => details?.view, name)),
                ...['fullscreen', 'playlist', 'input', 'overflow', 'sampling', 'correction', 'columnCorrection',
                    'chatCorrection', 'current'].map((name) => dropPart((draft) => draft, name))
            ]
        };
    }

    // The latest rows matter most: the panel is opened when something is wrong.
    function buildTransition(report) {
        const { rows, ...rest } = report.history.transitions;
        return {
            draft: { status: rest.navigations ? 'OBSERVED' : 'NOT_OBSERVED', correction: compactCorrection(report.correction), ...rest, rows },
            reducers: [
                { name: 'oldestCorrections', take: shiftFrom(({ correction }) => correction.log, 4) },
                { name: 'oldestRows', take: shiftFrom((draft) => draft.rows) }
            ]
        };
    }

    const BUILDERS = {
        summary: buildSummary, fullscreen: buildFullscreen, input: buildInput, playlist: buildPlaylist,
        width: buildWidth, transition: buildTransition
    };

    // envelope: build id and boot state, both constants of the build.
    function exportCompact(report, kind, envelope = {}, limit = LIMIT) {
        const { draft, reducers } = report.enabled
            ? BUILDERS[kind](report) : { draft: { status: 'DISABLED' }, reducers: [] };
        return fit({ schema: 'ynv-compact/1', kind, ...envelope, ...draft }, reducers, limit);
    }

    const api = { LIMIT, KINDS, exportCompact };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewCompactExport = api;
})(typeof window !== 'undefined' ? window : globalThis);
