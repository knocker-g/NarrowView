// Diagnostic collector and export. NOT part of the product manifest: a
// separate diagnostic build loads it, passes `probe` to createLifecycle and
// `trace: true` to createAdapter, then calls attach(lifecycle).
//
// It performs no DOM access of its own. Output is built field by field from
// status codes, constant selectors, counters and geometry numbers. URLs, video
// and playlist ids, page text and raw error messages are never copied.
(function (global) {
    const isNode = typeof require === 'function';
    const {
        computeVideoContent, computeOverlap, computeOutside, computeFitCandidate
    } = isNode ? require('./video-content.js') : global.YouTubeNarrowViewVideoContent;
    const { classifyChatState } = isNode ? require('./chat-state.js') : global.YouTubeNarrowViewChatState;
    const {
        createInputLog, createPlaylistLog, createOverflowLog, createChatOpenLog, createBrandingLog, createTransitionLog,
        describeTransitionView
    } = isNode
        ? require('./diagnostic-recorders.js') : global.YouTubeNarrowViewDiagnosticRecorders;
    const { exportCompact } = isNode
        ? require('./compact-export.js') : global.YouTubeNarrowViewCompactExport;
    const SCHEMA = 'ynv-diagnostics/1';
    const NOT_IMPLEMENTED = 'NOT_IMPLEMENTED';
    const DEFAULT_LIMIT = 20;
    const MAX_LIMIT = 100;
    const DEFAULT_KEY_LIMIT = 40;
    const MAX_CORRECTION_ENTRIES = 24;
    const MAX_ATTEMPTS = 5;
    const MAX_RECHECK_ROWS = 6;
    const MAX_CHAT_RUNS = 12;
    const MAX_DETAILS_ENTRIES = 6;
    // Parts of the page that are of no interest for its width.
    const PART_ELEMENTS = Object.freeze(['title', 'description', 'descriptionToggle', 'chatToggle', 'chatEntry', 'entryToggle']);
    const PAGE_SLOTS = Object.freeze(['homeBefore', 'watchFirst', 'watchLatest', 'homeAfter', 'now']);
    const EVENTS = Object.freeze([
        'currententrychange', 'popstate', 'resize', 'orientation-change',
        'visual-viewport-resize', 'visual-viewport-scroll', 'pagehide', 'pageshow',
        'mutation', 'element-resize',
        'fullscreenchange', 'layout-transition', 'video-metadata', 'video-resize',
        'manual-refresh', 'delayed-sample', 'document-scroll', 'settle-check', 'quiet-check', 'focus-change'
    ]);
    const NAVIGATION_EVENTS = Object.freeze(['currententrychange', 'popstate']);
    const ERROR_TYPES = Object.freeze([
        'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError',
        'DOMException', 'DataCloneError', 'InvalidStateError', 'NotFoundError', 'SecurityError'
    ]);
    // Elements every watch page is expected to have.
    const CORE_ELEMENTS = Object.freeze(['player', 'video', 'details']);

    const round = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);
    // Page zoom and pixel ratio are fractions; one decimal would hide 0.34 vs 0.42.
    const roundRatio = (value) => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);
    const errorType = (name) => (ERROR_TYPES.includes(name) ? name : 'OtherError');
    const mapValues = (object, map) =>
        Object.fromEntries(Object.entries(object).map(([key, value]) => [key, map(value, key)]));

    // --- sanitized description of one lifecycle result ---

    // Faults are fixed codes. Cut all the same, should a message ever follow one.
    const reasonCode = (reason) =>
        reason.replace(/((?:evaluation|policy)-error):[\s\S]*$/, '$1');

    const describeDecisions = (decisions) =>
        mapValues(decisions, ({ state, reason }) => ({ state, reason: reasonCode(reason) }));

    function describeNumbers(reading, fields) {
        return {
            status: reading.status,
            ...(reading.status === 'MEASURED' &&
                Object.fromEntries(fields.map((field) =>
                    [field, field === 'scale' ? roundRatio(reading.scale) : round(reading[field])]))),
            ...(reading.status === 'ERROR' && { errorType: errorType(reading.errorType) })
        };
    }

    // candidates: { selector: [matches, rendered] }; untried selectors are absent.
    const describeCandidates = ({ candidates }) => (candidates ? {
        candidates: Object.fromEntries(candidates.map(
            ({ selector, matches, rendered }) => [selector, [matches, rendered]]))
    } : {});

    function describeElement(reading) {
        const { rect } = reading;
        return {
            ...describeNumbers(reading, []),
            selector: reading.selector,
            node: reading.nodeId,
            rect: rect ? [rect.top, rect.left, rect.width, rect.height].map(round) : null,
            ...describeCandidates(reading)
        };
    }

    const rectList = (rect) => (rect ? [rect.top, rect.left, rect.width, rect.height].map(round) : null);
    const oneOf = (value, allowed) => (allowed.includes(value) ? value : 'OTHER');

    // Overflowing content can enlarge innerWidth beyond the document width.
    function classifyWidth(layoutViewport, page) {
        if (layoutViewport.status !== 'MEASURED' || page.status !== 'MEASURED') return 'UNKNOWN';
        const { width } = layoutViewport;
        if (Math.abs(width - page.clientWidth) <= 1) return 'MATCHES_CLIENT';
        const overflows = page.scrollWidth > page.clientWidth + 1;
        return width > page.clientWidth && overflows && Math.abs(width - page.scrollWidth) <= 1
            ? 'EXPANDED_BY_OVERFLOW' : 'OTHER_DIFFERENCE';
    }

    function describeScreen(snapshot) {
        const { elements, trace, layoutViewport } = snapshot;
        const { video, page, fullscreen, topmost } = trace;
        const chatState = classifyChatState(snapshot);
        const content = computeVideoContent(elements.video.rect, video);
        const candidate = computeFitCandidate(elements.player.rect, video);
        const describeOverlap = (target) => {
            // A box that is not shown cannot cover anything.
            const shown = !['ABSENT', 'NOT_DISPLAYED', 'HIDDEN', 'OUTSIDE_FULLSCREEN', 'OFFSCREEN'].includes(chatState);
            if (!shown) return { status: 'NOT_APPLICABLE', rect: null, ratio: null };
            const { status, rect, ratio } = computeOverlap(target, elements.nativeChat.rect);
            return { status, rect: rectList(rect), ratio: roundRatio(ratio) };
        };
        return {
            fullscreen: {
                ...describeNumbers(fullscreen, []),
                state: fullscreen.state ?? 'UNKNOWN',
                containsVideo: fullscreen.containsVideo ?? null,
                containsChat: fullscreen.containsChat ?? null
            },
            chatState,
            video: {
                ...describeNumbers(video, ['intrinsicWidth', 'intrinsicHeight']),
                objectFit: video.status === 'MEASURED'
                    ? oneOf(video.objectFit, ['fill', 'contain', 'cover', 'none', 'scale-down']) : null,
                objectPosition: video.status === 'MEASURED'
                    ? (/^[-\d.%px ]{1,40}$/.test(video.objectPosition) ? video.objectPosition : 'OTHER') : null,
                box: rectList(elements.video.rect),
                content: { status: content.status, reason: content.reason, rect: rectList(content.rect) }
            },
            chatOverlap: {
                videoBox: describeOverlap(elements.video),
                videoContent: describeOverlap(content),
                topmost: topmost.status === 'MEASURED' ? topmost.owner : 'UNKNOWN'
            },
            // Compared with the player as it is now; the chat width is not subtracted.
            fit: {
                outsidePlayer: computeOutside(content.rect ?? elements.video.rect, elements.player.rect)?.map(round) ?? null,
                candidate: rectList(candidate),
                candidateOverlap: describeOverlap({ status: candidate ? 'MEASURED' : 'UNKNOWN', rect: candidate }).status
            },
            page: {
                ...describeNumbers(page, ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight',
                    'screenWidth', 'screenHeight']),
                orientation: page.status === 'MEASURED' ? oneOf(page.orientation, [
                    'portrait-primary', 'portrait-secondary', 'landscape-primary', 'landscape-secondary'
                ]) : null,
                innerWidth: classifyWidth(layoutViewport, page)
            }
        };
    }

    const describePath = (boxes, clientWidth) => boxes.map((box) => ({
        label: box.label,
        parent: box.parent,
        left: round(box.rect[1]),
        width: round(box.rect[2]),
        // Positive: how far the border box and its margin leave the page.
        excess: round(box.rect[1] + box.rect[2] - clientWidth),
        excessWithMargin: round(box.rect[1] + box.rect[2] + box.margin[1] - clientWidth),
        contentExcess: box.scrollWidth - box.clientWidth,
        scrollLeft: round(box.scrollLeft),
        overflowX: box.overflowX,
        position: box.position,
        minWidth: box.minWidth,
        boxSizing: box.boxSizing,
        marginX: [box.margin[3], box.margin[1]].map(round),
        paddingX: [box.padding[3], box.padding[1]].map(round),
        isTransformed: box.transform !== 'none',
        pseudo: box.pseudo,
        holdsWatch: box.holdsWatch,
        isLast: box.isLast
    }));

    // Left and right edges in page coordinates, so that they can be compared.
    function describeColumn(t, snapshot, verdict, { fixed, clipped, path = null }, setting) {
        const { elements, column, scroll, overflow, clientViewport, layoutViewport, trace } = snapshot;
        const edges = ({ left, width }) => [left + scroll.x, left + scroll.x + width].map(round);
        const readEdges = ({ status, rect }) => (rect ? edges(rect) : status);
        return {
            t,
            verdict,
            setting,
            client: [clientViewport.width, clientViewport.height].map(round),
            inner: [layoutViewport.width, layoutViewport.height].map(round),
            screen: [trace.page.screenWidth, trace.page.screenHeight].map(round),
            scrollWidth: round(overflow.document.scrollWidth),
            scrollX: round(scroll.x),
            // How much content is wider than its box.
            excess: {
                document: round(overflow.document.overflowX),
                watch: round(overflow.watchRoot.overflowX),
                details: round(overflow.details.overflowX),
                column: round(column.contentExcess),
                playlist: round(trace.playlist.overflowX)
            },
            minWidth: round(column.minWidth),
            margin: column.margin?.map(round) ?? null,
            padding: column.padding?.map(round) ?? null,
            // How many controls of the details can and cannot be reached.
            controls: column.controls
                ? [column.controls.reachable.length, column.controls.unreachable.length] : null,
            edges: {
                watch: readEdges(snapshot.watchRoot),
                container: column.container ? edges(column.container) : column.status,
                ...mapValues(Object.fromEntries(Object.entries(elements)
                    .filter(([name]) => !PART_ELEMENTS.includes(name))), readEdges)
            },
            fixed: fixed.status === 'MEASURED'
                ? fixed.boxes.map(({ label, left, width }) => [label, round(left), round(left + width)]) : fixed.status,
            fixedTruncated: fixed.truncated ?? null,
            // Content that is cut off inside its box; compare before and after.
            clipped: clipped.status === 'MEASURED'
                ? clipped.rows.map(({ label, excess, how }) => [label, round(excess), how]) : clipped.status,
            clippedTruncated: clipped.truncated ?? null,
            // From the column to whatever sticks out, while it was applied.
            ...(path && {
                path: path.status === 'MEASURED' ? describePath(path.boxes, path.page.clientWidth) : path.status,
                pathTruncated: path.truncated ?? null
            })
        };
    }

    function placeAgainstPlayer(element, player) {
        if (!element.rect || !player.rect) return 'UNKNOWN';
        if (element.rect.top >= player.rect.top + player.rect.height) return 'BELOW_PLAYER';
        if (element.rect.left >= player.rect.left + player.rect.width) return 'BESIDE_PLAYER';
        return 'OVERLAPPING_PLAYER';
    }

    function describeResult({ snapshot, capabilities, eligibility, applicability }) {
        const { elements, trace } = snapshot;
        const place = (name) => placeAgainstPlayer(elements[name], elements.player);
        return {
            generation: snapshot.identity.generation,
            revision: snapshot.identity.revision,
            targetBinding: snapshot.targetBinding,
            applicability,
            root: snapshot.identity.rootKey,
            frame: snapshot.identity.frameKey,
            layoutViewport: describeNumbers(snapshot.layoutViewport, ['width', 'height']),
            visualViewport: describeNumbers(snapshot.visualViewport,
                ['width', 'height', 'offsetTop', 'offsetLeft', 'scale']),
            scroll: describeNumbers(snapshot.scroll, ['x', 'y']),
            overflow: mapValues(snapshot.overflow, (reading) =>
                describeNumbers(reading, ['scrollWidth', 'clientWidth', 'overflowX'])),
            watchRoot: describeElement(snapshot.watchRoot),
            elements: mapValues(elements, describeElement),
            playlistRequested: snapshot.target.listId !== null,
            placement: {
                details: place('details'),
                nativeChat: place('nativeChat'),
                playlist: place('playlist')
            },
            capabilities: describeDecisions(capabilities),
            eligibility: describeDecisions(eligibility),
            ...(trace && describeScreen(snapshot)),
            ...(trace && {
                trace: {
                    app: { ...describeNumbers(trace.app, []), ...describeCandidates(trace.app) },
                    pageManager: {
                        ...describeNumbers(trace.pageManager, []), ...describeCandidates(trace.pageManager)
                    },
                    chatIframe: {
                        ...describeNumbers(trace.chatIframe, []),
                        rect: rectList(trace.chatIframe.rect),
                        ...describeCandidates(trace.chatIframe)
                    },
                    chatFocused: trace.chatFocused,
                    playlist: {
                        ...describeNumbers(trace.playlist, ['overflowX']),
                        overflowX: round(trace.playlist.overflowX),
                        collapsed: trace.playlist.collapsed ?? null,
                        visible: trace.playlist.visible ?? null
                    },
                    devicePixelRatio: roundRatio(trace.devicePixelRatio)
                }
            })
        };
    }

    // --- the chat below the player ---

    const describeHold = (values) => (!values?.hold ? values?.outcome ?? 'none' : values.hold.isOpening ? 'opening' : 'set');

    // Vertical positions as they are visible; all but the scroll offset.
    function describeChatSample({ elements, visualViewport, scroll, chatStack }, values = null) {
        const { player, nativeChat } = elements;
        const chat = nativeChat.rect;
        const visibleBottom = visualViewport.offsetTop + visualViewport.height;
        const chatBottom = chat.top + chat.height;
        // The input is at the bottom of the frame, which cannot be read: this is
        // where the outer box ends.
        const bottomEdge = chatBottom <= visualViewport.offsetTop ? 'ABOVE_VIEW'
            : chatBottom > visibleBottom - (chatStack.bottomInset ?? 0) + 1 ? 'BELOW_VIEW' : 'IN_VIEW';
        return [...[
            visualViewport.height, visualViewport.offsetTop, scroll.y,
            player.rect ? player.rect.top + player.rect.height : null, chat.top, chat.height,
            // Positive: the chat ends above the visible bottom. Negative: hidden part.
            visibleBottom - chatBottom,
            chatStack.stack.gap, chatStack.block.gap,
            chatBottom - visualViewport.offsetTop, // below the visible top
            player.rect ? player.rect.top : null,
            chatStack.shift ?? 0 // how far the page is moved down for the scrolling
        ].map(round), roundRatio(chatStack.playerBlock?.scale ?? null), describeHold(values), bottomEdge];
    }

    function describeChatStage(snapshot, spacing) {
        const { elements, scroll, clientViewport, chatStack, stage } = snapshot;
        const { rect: chat } = elements.nativeChat;
        const pageBox = (rect) => rect && [rect.top + scroll.y, rect.top + scroll.y + rect.height].map(round);
        return {
            client: [clientViewport.width, clientViewport.height].map(round),
            values: chat && chatStack.status === 'MEASURED' ? describeChatSample(snapshot) : null,
            player: pageBox(elements.player.rect),
            chat: pageBox(chat),
            iframe: pageBox(stage?.chatIframe?.rect ?? null),
            isClear: chatStack.isClear ?? null,
            isChatCovered: chatStack.isChatCovered ?? null,
            // Space that stays, because it is not in a box of the chat.
            remaining: round(chatStack.remaining),
            bottomInset: round(chatStack.bottomInset),
            tallest: round(chatStack.tallest),
            // From the chat outwards: [label, top, height, margins, paddings].
            spacing: spacing.status === 'MEASURED' ? spacing.rows.map(({ label, top, height, margin, padding }) =>
                [label, round(top + 0), round(height), margin.map(round), padding.map(round)]) : spacing.status
        };
    }

    // Results in the same situation share one history entry (latest wins), so
    // scrolling or a keyboard animation cannot push out other situations.
    function situationOf(result) {
        const { layoutViewport, visualViewport } = result;
        return JSON.stringify([
            result.generation, result.targetBinding, result.root, result.frame,
            layoutViewport.width, layoutViewport.height,
            visualViewport.status, Math.round((visualViewport.height ?? 0) / 100),
            Object.values(result.elements).map(({ status }) => status),
            Object.values(result.placement),
            result.fullscreen?.state, result.chatState
        ]);
    }

    // --- key events: fullscreen, chat and orientation changes ---

    const isFullscreen = (geometry) => !['NONE', 'UNKNOWN'].includes(geometry.fullscreen);

    function describeKeyGeometry(result) {
        const { page, layoutViewport: layout, visualViewport: visual, scroll } = result;
        return {
            fullscreen: result.fullscreen.state,
            chat: result.chatState,
            orientation: page.orientation,
            screen: [page.screenWidth ?? null, page.screenHeight ?? null],
            inner: [layout.width ?? null, layout.height ?? null],
            client: [page.clientWidth ?? null, page.clientHeight ?? null],
            visual: [visual.width ?? null, visual.height ?? null, visual.scale ?? null, visual.offsetTop ?? null],
            scroll: [scroll.x ?? null, scroll.y ?? null],
            player: result.elements.player.rect,
            videoBox: result.video.box,
            videoContent: result.video.content.rect ?? result.video.content.reason,
            chatRect: result.elements.nativeChat.rect,
            overlap: result.chatOverlap,
            fit: result.fit
        };
    }

    // Some browsers may keep reporting one orientation type in desktop mode.
    const isRotated = (a, b) => a.orientation !== b.orientation ||
        (a.screen[0] > a.screen[1]) !== (b.screen[0] > b.screen[1]);

    const CLOSED_CHAT = Object.freeze(['ABSENT', 'NOT_DISPLAYED', 'HIDDEN', 'COLLAPSED', 'OFFSCREEN']);

    function classifyChanges(previous, next, openedBefore) {
        if (!previous) return ['START'];
        const kinds = [];
        if (previous.generation !== next.generation) kinds.push('TARGET_CHANGED');
        const [from, to] = [previous.settled, next.first];
        if (isFullscreen(from) !== isFullscreen(to)) {
            kinds.push(isFullscreen(to) ? 'FULLSCREEN_ENTER' : 'FULLSCREEN_EXIT');
        } else if (from.fullscreen !== to.fullscreen) {
            kinds.push('FULLSCREEN_ELEMENT_CHANGED');
        }
        if (from.chat !== to.chat) {
            if (to.chat === 'OPEN') kinds.push(openedBefore ? 'CHAT_REOPENED' : 'CHAT_OPENED');
            else if (from.chat === 'OPEN' && CLOSED_CHAT.includes(to.chat)) kinds.push('CHAT_CLOSED');
            else kinds.push('CHAT_STATE_CHANGED');
        }
        if (isRotated(from, to)) kinds.push('ORIENTATION_CHANGED');
        return kinds;
    }

    // Rects are compared in page coordinates so that scrolling does not matter.
    function compareGeometry(before, after) {
        const toPage = ({ scroll }, rect) => rect && [rect[0] + scroll[1], rect[1] + scroll[0], rect[2], rect[3]];
        return ['player', 'videoBox', 'chatRect'].filter((name) => {
            const [a, b] = [toPage(before, before[name]), toPage(after, after[name])];
            if (!a || !b) return a !== b;
            return a.some((value, index) => Math.abs(value - b[index]) > 1);
        });
    }

    // Compares the latest state before each ENTER with the first state after its
    // EXIT that has the same target, chat state and orientation.
    function describeRestorations(entries) {
        return entries.flatMap((exit, index) => {
            if (!exit.kinds.includes('FULLSCREEN_EXIT')) return [];
            const outcome = (result, changed = []) => [{ exitSeq: exit.seq, result, changed }];
            const enterIndex = entries.slice(0, index)
                .findLastIndex(({ kinds }) => kinds.includes('FULLSCREEN_ENTER'));
            const before = enterIndex > 0 ? entries[enterIndex - 1] : null;
            if (!before || before.seq !== entries[enterIndex].seq - 1) return outcome('NO_BASELINE');
            const nextEnter = entries.findIndex(({ kinds }, at) => at > index && kinds.includes('FULLSCREEN_ENTER'));
            const following = entries.slice(index, nextEnter < 0 ? undefined : nextEnter);
            const isComparable = (a, b) => a.generation === b.generation &&
                a.settled.chat === b.settled.chat && !isRotated(a.settled, b.settled);
            const pair = entries.slice(0, enterIndex).reverse()
                .filter(({ settled }) => !isFullscreen(settled))
                .map((earlier) => [earlier, following.find((later) => isComparable(earlier, later))])
                .find(([, later]) => later);
            if (!pair) return outcome('NOT_COMPARABLE');
            const changed = compareGeometry(pair[0].settled, pair[1].settled);
            return outcome(changed.length ? 'DIFFERENT' : 'RESTORED', changed);
        });
    }

    // One entry per situation. Ordinary resizes only update `settled` of the
    // current entry, so they can never push another entry out.
    function createKeyLog(capacity) {
        const entries = [];
        const dropped = { important: 0, other: 0 };
        let seq = 0;
        let pending = 0;
        let coalesced = 0;
        let openedGeneration = null;

        const isImportant = ({ kinds, baseline }) => baseline ||
            kinds.some((kind) => /^(FULLSCREEN|CHAT)_/.test(kind));

        function evict() {
            if (entries.length <= capacity) return;
            // Never the entry in use, and unimportant ones first.
            const other = entries.slice(0, -1).findIndex((entry) => !isImportant(entry));
            dropped[other < 0 ? 'important' : 'other'] += 1;
            entries.splice(Math.max(other, 0), 1);
        }

        return {
            fullscreenEvent() { pending += 1; },
            add(t, result, source) {
                // More than one event before a measurement: states in between were not seen.
                coalesced += Math.max(0, pending - 1);
                pending = 0;
                const geometry = describeKeyGeometry(result);
                const { generation } = result;
                const previous = entries.at(-1);
                const kinds = classifyChanges(previous, { generation, first: geometry }, openedGeneration === generation);
                if (geometry.chat === 'OPEN') openedGeneration = generation;
                const asDelayed = (since, from) => ({
                    t, after: round(t - since), moved: compareGeometry(from, geometry), geometry
                });
                if (!kinds.length) {
                    Object.assign(previous, { settledT: t, samples: previous.samples + 1, settled: geometry });
                    if (source === 'DELAYED') previous.delayed = asDelayed(previous.t, previous.first);
                    return;
                }
                if (kinds.includes('FULLSCREEN_ENTER')) previous.baseline = true;
                seq += 1;
                entries.push({
                    seq, t, settledT: t, samples: 1, generation, kinds, source, first: geometry, settled: geometry,
                    // A change that only the delayed sample noticed.
                    ...(source === 'DELAYED' && previous && { delayed: asDelayed(previous.t, previous.settled) })
                });
                evict();
            },
            describe: () => ({
                limit: capacity,
                recorded: seq,
                dropped: { ...dropped },
                fullscreenEvents: { coalesced, pending },
                complete: dropped.important === 0 && coalesced === 0 && pending === 0,
                restorations: describeRestorations(entries),
                entries: entries.map((entry) => ({ ...entry }))
            })
        };
    }

    function frameChange(previous, next) {
        if (previous === next) return null;
        const wasPresent = previous.startsWith('node:');
        const isPresent = next.startsWith('node:');
        if (!wasPresent && !isPresent) return null;
        if (!wasPresent) return 'appeared';
        if (!isPresent) return 'disappeared';
        return previous.split('/')[0] === next.split('/')[0] ? 'iframeChanged' : 'replaced';
    }

    const isReady = ({ targetBinding, watchRoot, elements }) => targetBinding === 'MATCH' &&
        [watchRoot, elements.player, elements.video].every(({ status }) => status === 'MEASURED');

    // --- stop points, most fundamental first ---

    function findStopPoints({ state, status, navigation, measurement, measurementState, hasPolicy }) {
        const findings = [];
        const add = (code, at = null) => findings.push({ code, at });

        if (state !== 'RUNNING') {
            add(`RUNTIME_${state}`);
            return findings;
        }
        if (navigation.result === 'MISSED') add('NAVIGATION_EVENT_MISSED');
        if (!navigation.apiAvailable) add('NAVIGATION_API_UNAVAILABLE');
        if (status.pageState !== 'WATCH') {
            add(status.pageState === 'NOT_WATCH' ? 'PAGE_NOT_WATCH' : 'PAGE_UNKNOWN', status.pageReason);
            return findings;
        }
        if (status.viewportClass === 'WIDE' && !status.observing) {
            add('VIEWPORT_WIDE');
            return findings;
        }
        if (!measurement) {
            add('NOT_MEASURED', measurementState);
        } else if (measurement.watchRoot.status === 'MISSING') {
            add('SELECTOR_NOT_MATCHED', 'watchRoot');
        } else {
            const expected = [
                ['watchRoot', measurement.watchRoot],
                // Details are normally not rendered in fullscreen.
                ...CORE_ELEMENTS.filter((name) => name !== 'details' ||
                    !measurement.fullscreen || measurement.fullscreen.state === 'NONE')
                    .map((name) => [name, measurement.elements[name]]),
                ...(measurement.playlistRequested ? [['playlist', measurement.elements.playlist]] : [])
            ];
            const missing = expected.filter(([, { status: value }]) => value === 'MISSING');
            missing.forEach(([name]) => add('SELECTOR_NOT_MATCHED', name));
            if (measurement.targetBinding !== 'MATCH') add(`TARGET_${measurement.targetBinding}`);
            [
                ['layoutViewport', measurement.layoutViewport],
                ...expected,
                // Optional: absence is normal, a failed read is not.
                ...['nativeChat', 'playlist']
                    .filter((name) => !expected.some(([known]) => known === name))
                    .filter((name) => !['MISSING', 'NOT_RENDERED'].includes(measurement.elements[name].status))
                    .map((name) => [name, measurement.elements[name]])
            ].filter(([, { status: value }]) => value !== 'MEASURED' && value !== 'MISSING')
                .forEach(([name, { status: value }]) => add('GEOMETRY_UNAVAILABLE', `${name}:${value}`));
        }
        // Expected until the threshold is decided from real-device evidence.
        if (status.viewportReason === 'threshold-undecided') add('THRESHOLD_UNDECIDED');
        if (!hasPolicy) add('POLICY_NOT_IMPLEMENTED');
        return findings;
    }

    // --- collector ---

    function createDiagnostics({ now, enabled = false, limit = DEFAULT_LIMIT, keyLimit = DEFAULT_KEY_LIMIT }) {
        if (!enabled) {
            const report = () => ({ schema: SCHEMA, enabled: false });
            return {
                probe: null,
                attach() {},
                markNext() {},
                setSampling() {},
                setEntryWait() {},
                exportCompact: (kind, envelope, limit) => exportCompact(report(), kind, envelope, limit),
                exportReport: report,
                exportText: () => JSON.stringify(report())
            };
        }

        const clamp = (value, fallback, min) =>
            (Number.isInteger(value) ? Math.min(Math.max(value, min), MAX_LIMIT) : fallback);
        const capacity = clamp(limit, DEFAULT_LIMIT, 1);
        const keyLog = createKeyLog(clamp(keyLimit, DEFAULT_KEY_LIMIT, 2));
        const createLog = () => ({ entries: [], dropped: 0 });
        const createdAt = now();
        let runtime = null;
        let startedAt = null;
        const listeners = {};
        const events = Object.fromEntries(EVENTS.map((name) => [name, 0]));
        const frames = { appeared: 0, disappeared: 0, replaced: 0, iframeChanged: 0 };
        const failures = {};
        const contexts = createLog();
        const measurements = createLog();
        const input = createInputLog();
        const playlist = createPlaylistLog();
        const overflow = createOverflowLog();
        const transitions = createTransitionLog();
        let nextSource = 'EVENT';
        let latest = null; // { description, source, t }
        let readSampling = () => null;
        let navigations = 0;
        let missedNavigations = 0;
        let staleCallbacks = 0;
        let measureCount = 0;
        let measureStartedAt = null;
        let lastMeasureMs = null;
        let maxMeasureMs = null;
        let firstMeasuredAt = null;
        let mutation = null;
        let earlyStyle = null;
        const corrections = { fullscreen: null, column: null, chat: null };
        let chatStages = null;
        const chatRuns = { dropped: 0, entries: [] };
        const pages = {};
        let columnStages = null;
        let startCheck = null;
        let lostControls = null;
        let rechecks = null;
        let widthPath = null;
        const chatOpen = createChatOpenLog();
        let readEntryWait = null; // what the entry told about waiting, so far
        const detailsLog = {}; // feature -> the latest decisions
        let detailsView = null;
        let branding = null; // created with the first reading
        let current = null; // timing of the current context
        let lastFrame = null;
        let lastSituation = null;

        const since = (from, to = now()) => (from === null || to === null ? null : round(to - from));

        function push(log, entry) {
            log.entries.push(entry);
            if (log.entries.length <= capacity) return;
            log.entries.shift();
            log.dropped += 1;
        }

        // Every change of a decision, so that a no-op can be explained too.
        function logCorrection(name, { state, reason }) {
            corrections[name] ??= { applied: 0, released: 0, dropped: 0, entries: [] };
            const correction = corrections[name];
            if (state === 'APPLIED' && reason === 'unconfirmed') correction.applied += 1;
            if (state === 'RELEASED') correction.released += 1;
            correction.entries.push({ t: since(createdAt), state, reason: reasonCode(reason) });
            if (correction.entries.length <= MAX_CORRECTION_ENTRIES) return;
            correction.entries.shift();
            correction.dropped += 1;
        }

        const describeCorrection = (correction) => (correction
            ? { ...correction.entries.at(-1), ...correction, entries: [...correction.entries] }
            : { state: NOT_IMPLEMENTED });

        const handlers = {
            start() { startedAt = now(); },
            listener({ name, available }) { listeners[name] = available; },
            event(name) {
                events[name] += 1;
                transitions.event(name);
                if (name === 'fullscreenchange') keyLog.fullscreenEvent();
            },
            'stale-callback'() { staleCallbacks += 1; },
            'measure-start'() { measureStartedAt = now(); },
            failure(error) {
                const type = errorType(error?.name);
                failures[type] = (failures[type] ?? 0) + 1;
            },
            'subscriber-failure'({ code, notification }) {
                const key = `${code}:${notification}`;
                failures[key] = (failures[key] ?? 0) + 1;
            },
            mutation({ state, applied }) {
                mutation ??= { state: 'CONNECTED', applied: 0, outcomes: {} };
                mutation.applied = applied;
                mutation.outcomes[state] = (mutation.outcomes[state] ?? 0) + 1;
            },
            'fullscreen-video'(detail) {
                logCorrection('fullscreen', detail);
                transitions.decided(since(createdAt), detail.state, reasonCode(detail.reason));
            },
            'watch-column': (detail) => logCorrection('column', detail),
            'chat-fit': (detail) => logCorrection('chat', detail),
            'watch-details'({ feature, state, reason }) {
                detailsLog[feature] ??= [];
                detailsLog[feature].push([since(createdAt), state, reasonCode(reason)]);
                if (detailsLog[feature].length > MAX_DETAILS_ENTRIES) detailsLog[feature].shift();
            },
            'early-style'({ state, reason }) {
                earlyStyle = { state, reason, contextToDecision: since(current?.at ?? null) };
            },
            context({ cause, navigated, status }) {
                const at = now();
                if (navigated) {
                    navigations += 1;
                    if (!NAVIGATION_EVENTS.includes(cause)) missedNavigations += 1;
                }
                transitions.context(since(createdAt, at), { navigated, fullscreen: status.fullscreen });
                current = { at, measuredAt: null, readyAt: null };
                lastFrame = null;
                latest = null;
                nextSource = 'EVENT';
                push(contexts, {
                    t: since(createdAt, at),
                    cause,
                    navigated,
                    generation: status.generation,
                    page: status.pageState,
                    pageReason: status.pageReason,
                    viewport: status.viewportClass,
                    observing: status.observing
                });
            },
            measured(result) {
                const at = now();
                const description = describeResult(result);
                measureCount += 1;
                lastMeasureMs = since(measureStartedAt, at);
                maxMeasureMs = Math.max(maxMeasureMs ?? 0, lastMeasureMs);
                firstMeasuredAt ??= at;
                current.measuredAt ??= at;
                if (isReady(description)) current.readyAt ??= at;
                const change = lastFrame === null ? null : frameChange(lastFrame, description.frame);
                if (change) frames[change] += 1;
                lastFrame = description.frame;

                recordChatState(result.snapshot);
                const source = nextSource;
                nextSource = 'EVENT';
                latest = { description, source, t: since(createdAt, at) };
                if (description.fullscreen) {
                    keyLog.add(latest.t, description, source);
                    input.add(latest.t, description, source);
                    playlist.add(latest.t, description, source);
                }

                const situation = situationOf(description);
                if (situation === lastSituation) {
                    const { t, samples } = measurements.entries.pop();
                    measurements.entries.push({
                        t, lastT: since(createdAt, at), samples: samples + 1, ...description
                    });
                } else {
                    push(measurements, {
                        t: since(createdAt, at), lastT: since(createdAt, at), samples: 1, ...description
                    });
                }
                lastSituation = situation;
            }
        };

        const isChatClosed = (state) => ['COLLAPSED', 'NOT_DISPLAYED', 'HIDDEN', 'ABSENT'].includes(state);

        function recordChatState(snapshot) {
            const { parts, elements, stage } = snapshot;
            if (!parts) return;
            const { rect } = elements.nativeChat;
            chatOpen.measured(since(createdAt), {
                target: snapshot.identity.targetKey,
                isClosed: isChatClosed(classifyChatState(snapshot)),
                frame: rect && { height: rect.height, isCollapsed: parts.chatFrame.isCollapsed === true },
                isIframeShown: stage?.chatIframe?.rect?.height > 0
            });
        }

        function describeState(status) {
            if (!status) return 'NOT_STARTED';
            if (!status.running) return startedAt === null ? 'NOT_STARTED' : 'STOPPED';
            return status.suspended ? 'SUSPENDED' : 'RUNNING';
        }

        function exportReport() {
            const policies = Object.entries({
                FULLSCREEN_VIDEO: corrections.fullscreen, WATCH_COLUMN: corrections.column, CHAT_FIT: corrections.chat
            })
                .filter(([, correction]) => correction).map(([name]) => name);
            const status = runtime?.getStatus() ?? null;
            const state = describeState(status);
            const result = runtime?.getCurrent() ?? null;
            const measurement = result ? describeResult(result) : null;
            const measurementState = measurement ? 'CURRENT'
                : status?.staleField ? 'STALE'
                    : status?.framePending ? 'PENDING' : 'NONE';
            const missed = missedNavigations > 0 || status?.pageInSync === false;
            const navigation = {
                apiAvailable: listeners.currententrychange ?? false,
                // NOT_EXERCISED: no in-page navigation happened, so nothing is proven.
                result: missed ? 'MISSED' : navigations > 0 ? 'RECEIVED' : 'NOT_EXERCISED',
                navigations,
                missed: missedNavigations,
                pageInSync: status?.pageInSync ?? null
            };
            const findings = findStopPoints({
                state, status, navigation, measurement, measurementState, hasPolicy: policies.length > 0
            });
            return {
                schema: SCHEMA,
                enabled: true,
                stopPoint: findings[0].code,
                findings,
                runtime: {
                    state,
                    generation: status?.generation ?? null,
                    revision: status?.revision ?? null,
                    page: status?.pageState ?? null,
                    pageReason: status?.pageReason ?? null,
                    viewport: status?.viewportClass ?? null,
                    viewportReason: status?.viewportReason ?? null,
                    applicability: status?.applicability ?? null
                },
                navigation,
                listeners: { ...listeners },
                events: { ...events },
                staleCallbacks,
                measurementState,
                staleField: status?.staleField ?? null,
                measurement,
                policy: { state: policies.join('+') || NOT_IMPLEMENTED },
                correction: describeCorrection(corrections.fullscreen),
                columnCorrection: describeCorrection(corrections.column),
                chatCorrection: describeCorrection(corrections.chat),
                mutation: mutation
                    ? { ...mutation, outcomes: { ...mutation.outcomes } }
                    : { state: NOT_IMPLEMENTED, applied: null },
                frames: { ...frames },
                timing: {
                    startToFirstMeasured: since(startedAt, firstMeasuredAt),
                    contextToMeasured: since(current?.at ?? null, current?.measuredAt ?? null),
                    contextToReady: since(current?.at ?? null, current?.readyAt ?? null),
                    measureCount,
                    lastMeasure: lastMeasureMs,
                    maxMeasure: maxMeasureMs,
                    earlyStyle: earlyStyle ?? { state: NOT_IMPLEMENTED },
                    correction: corrections.fullscreen?.entries.at(-1).state ?? NOT_IMPLEMENTED
                },
                failures: { ...failures },
                history: {
                    limit: capacity,
                    keyEvents: keyLog.describe(),
                    sampling: readSampling(),
                    input: input.describe(),
                    playlist: playlist.describe(),
                    transitions: transitions.describe(),
                    overflow: overflow.describe(),
                    widthPath,
                    columnStages: columnStages && { ...columnStages },
                    startCheck,
                    lostControls: lostControls && structuredClone(lostControls),
                    rechecks: rechecks && structuredClone({ counts: rechecks.counts, rows: rechecks.rows }),
                    chatStages: chatStages && { ...chatStages },
                    chatRuns: { dropped: chatRuns.dropped, entries: chatRuns.entries.map((run) => ({ ...run })) },
                    pages: { ...pages },
                    ...(branding && { branding: branding.describe(result) }),
                    ...(Object.keys(detailsLog).length && {
                        details: { log: structuredClone(detailsLog), view: detailsView, chatOpen: chatOpen.describe(since(createdAt)), ...(readEntryWait && { wait: readEntryWait() }) }
                    }),
                    contexts: { dropped: contexts.dropped, entries: [...contexts.entries] },
                    measurements: { dropped: measurements.dropped, entries: [...measurements.entries] }
                }
            };
        }

        return {
            probe: (name, detail) => handlers[name](detail),
            attach(lifecycle) { runtime = lifecycle; },
            // Labels the next measurement: DELAYED or MANUAL instead of EVENT.
            markNext(source) { nextSource = source; },
            setSampling(read) { readSampling = read; },
            setEntryWait(read) { readEntryWait = read; },
            getLatestSource: () => latest?.source ?? null,
            // The outer box of the chat, for placing the button beside its controls.
            getChatBox() {
                const { chatState, fullscreen, scroll, elements } = latest?.description ?? {};
                // Without a box of its own a closed chat is represented by its entry.
                const isEntry = ['NOT_DISPLAYED', 'HIDDEN'].includes(chatState) && Boolean(elements.chatEntry?.rect);
                const rect = (isEntry ? elements.chatEntry : elements?.nativeChat)?.rect ?? null;
                return rect && {
                    top: rect[0], height: rect[3], scrollY: scroll.y ?? null,
                    isClosed: fullscreen?.state === 'NONE' && (isEntry || chatState === 'COLLAPSED')
                };
            },
            // What the delayed sampler compares between two measurements.
            getSamplingKeys() {
                const { description: d } = latest;
                return {
                    frame: d.frame,
                    fullscreen: d.fullscreen.state !== 'NONE',
                    state: JSON.stringify([d.fullscreen.state, d.chatState, d.frame, d.page.orientation,
                        d.page.screenWidth > d.page.screenHeight, playlist.state(), input.phase()]),
                    geometry: JSON.stringify([d.elements.player.rect, d.video.box, d.elements.nativeChat.rect,
                        d.elements.playlist.rect, d.visualViewport.height])
                };
            },
            // Box readings are expensive, so they are taken only when they add something.
            needsBoxes: () => Boolean(latest) && overflow.isNeeded(latest.description, latest.source),
            recordBoxes(reading) {
                overflow.add(latest.t, latest.description, latest.source, {
                    status: reading.status,
                    ...(reading.status === 'ERROR' && { errorType: errorType(reading.errorType) }),
                    clientWidth: reading.clientWidth ?? null,
                    scrollWidth: reading.scrollWidth ?? null,
                    truncated: reading.truncated ?? null,
                    boxes: (reading.boxes ?? []).map((box) => ({
                        ...box, rect: box.rect.map(round), margin: box.margin.map(round), padding: box.padding.map(round)
                    }))
                });
            },
            // One reading on request; the latest one is kept.
            recordWidthPath({ status, errorType: type, page, scrollX, truncated, boxes = [] }) {
                widthPath = {
                    t: since(createdAt),
                    status,
                    ...(status === 'ERROR' && { errorType: errorType(type) }),
                    ...(status === 'MEASURED' && {
                        page: describeNumbers(page, ['clientWidth', 'clientHeight', 'scrollWidth', 'screenWidth', 'screenHeight']),
                        scrollX: round(scrollX),
                        truncated,
                        boxes: describePath(boxes, page.clientWidth)
                    })
                };
            },
            // The page before and after the column correction, and again if it was
            // withdrawn. Only the latest attempt is kept.
            recordColumnStage(stage, snapshot, verdict, readings, setting = null) {
                if (stage === 'before') {
                    columnStages = { attempts: [] };
                    // Shown until there are others: why it did not work before.
                    if (lostControls) lostControls.isEarlier = true;
                }
                columnStages[stage] = describeColumn(since(createdAt), snapshot,
                    // Only the applied correction is judged.
                    stage === 'after' ? verdict ?? 'OK' : verdict, readings, setting);
                if (stage !== 'after') return;
                const { t, scrollWidth, excess, edges, controls, margin, padding } = columnStages.after;
                const gutters = margin && padding && [0, 1].map((side) => round(margin[side] + padding[side]));
                columnStages.attempts.push([t, setting, columnStages.after.verdict, scrollWidth,
                    excess.details, edges.column, controls, gutters]);
                if (columnStages.attempts.length > MAX_ATTEMPTS) columnStages.attempts.shift();
            },
            // Every control that a setting has put out of reach: where its middle and
            // the edges that cut it off were before, and with that setting.
            recordLostControls(setting, ids, before, after, described) {
                if (!lostControls || lostControls.isEarlier) lostControls = { controls: [], moves: [] };
                const place = ({ left, right, limitLeft, limitRight }) =>
                    [left, right, (left + right) / 2, limitLeft, limitRight].map(round);
                for (const id of ids) {
                    let index = lostControls.controls.findIndex((control) => control.id === id);
                    if (index < 0) {
                        const row = described.status === 'MEASURED' ? described.rows.find((item) => item.id === id) : null;
                        if (!row) {
                            lostControls.others = (lostControls.others ?? 0) + 1;
                            continue;
                        }
                        const { label, around, width, relation } = row;
                        index = lostControls.controls.push({
                            id, label, around, width: round(width), relation, use: before[id].use, before: place(before[id])
                        }) - 1;
                    }
                    lostControls.moves.push([index, setting, ...place(after[id]), after[id].reason, after[id].cutBy, after[id].use]);
                }
            },
            // Why the choice was made again, what had failed before and how it ended.
            // 'ignored': too wide again, but nothing the correction could do about it.
            recordRecheck(step, { trigger = null, previous = null, result = null }, snapshot) {
                rechecks ??= { counts: { started: 0, ignored: 0 }, rows: [], open: null };
                const excess = snapshot ? round(snapshot.overflow.document.overflowX) : null;
                if (step === 'ended') {
                    // The row itself may have been dropped already.
                    if (rechecks.open) rechecks.open.splice(5, 3, since(createdAt), result, excess);
                    rechecks.open = null;
                    return;
                }
                const row = [since(createdAt), trigger, previous, excess, round(snapshot.column.contentExcess),
                    null, step === 'ignored' ? `ignored:${result}` : 'PENDING', null];
                rechecks.counts[step] += 1;
                rechecks.open = step === 'started' ? row : rechecks.open;
                rechecks.rows.push(row);
                if (rechecks.rows.length > MAX_RECHECK_ROWS) rechecks.rows.shift();
            },
            // What was compared before a correction was started or not: numbers and a
            // reason code. Only the latest one is kept.
            recordStartCheck(comparison, reason) {
                startCheck = {
                    t: since(createdAt),
                    reason: reason ?? 'OK',
                    ...(comparison && mapValues(comparison, (value) =>
                        (Array.isArray(value) ? value.map(round) : typeof value === 'number' ? round(value) : value)))
                };
            },
            // The page before and after the chat correction, and when it was withdrawn.
            recordChatStage(stage, snapshot, verdict, spacing) {
                if (stage === 'before') chatStages = {};
                chatStages[stage] = {
                    t: since(createdAt),
                    verdict: stage === 'after' ? verdict ?? 'OK' : verdict,
                    ...describeChatStage(snapshot, spacing)
                };
            },
            // The first and the latest measurement of every situation in a row, so
            // that opening and closing the keyboard can be followed.
            recordChatSample(snapshot, isApplied, isCovered, values = null) {
                if (snapshot.chatStack?.status !== 'MEASURED' || !snapshot.elements.nativeChat.rect) return;
                const row = [since(createdAt), Number(isApplied), Number(isCovered), values?.rule ?? null, ...describeChatSample(snapshot, values)];
                const key = JSON.stringify([isApplied, isCovered, row.at(-1), row.at(-2), Math.round(snapshot.visualViewport.height / 50)]);
                const run = chatRuns.entries.at(-1);
                if (run?.key === key) {
                    Object.assign(run, { last: row, samples: run.samples + 1 });
                    return;
                }
                chatRuns.entries.push({ key, samples: 1, first: row, last: row });
                if (chatRuns.entries.length <= MAX_CHAT_RUNS) return;
                chatRuns.entries.shift();
                chatRuns.dropped += 1;
            },
            // Touches while the chat is closed, and what followed. See createChatOpenLog().
            // point and pointerId are only compared, and not exported.
            recordTap: (type, hit, delay, { sinceScroll = null, sinceTouch = null, ...context } = {}) =>
                chatOpen.tap(since(createdAt), type, hit, round(delay),
                    { ...context, sinceScroll: round(sinceScroll), sinceTouch: round(sinceTouch) }),
            recordChatLoad: () => chatOpen.loaded(since(createdAt)),
            // Which boxes the parts of the details are. One reading on request.
            recordDetailsView({ status, errorType: type, ...view }) {
                const tidy = (value) => (typeof value === 'number' ? round(value)
                    : Array.isArray(value) ? value.map(tidy)
                        : value && typeof value === 'object' ? tidyObject(value) : value);
                const tidyObject = ({ error, errorType: inner, ...rest }) => ({
                    ...mapValues(rest, tidy), ...(inner && { errorType: errorType(inner) })
                });
                detailsView = {
                    t: since(createdAt), status, ...(status === 'ERROR' ? { errorType: errorType(type) } : tidyObject(view))
                };
            },
            // A logo of the creator over the picture. One reading on request, which
            // counts only for the page it was taken from.
            recordBranding(when, reading) {
                branding ??= createBrandingLog();
                branding.record(since(createdAt), when,
                    { ...reading, ...(reading.status === 'ERROR' && { errorType: errorType(reading.errorType) }) },
                    runtime.getStatus());
            },
            needsBranding: () => branding?.isOutdated(runtime.getCurrent()) ?? true,
            // The frame of the home page and of the watch page after it. One
            // reading per slot; the latest one is kept.
            recordPage(slot, { cause, kind, correction, frame }) {
                if (!PAGE_SLOTS.includes(slot)) return;
                const numbers = (value) => (Array.isArray(value) ? value.map(round) : value ?? null);
                const { status, errorType: type, isWatchShown, ...rest } = frame;
                pages[slot] = {
                    t: since(createdAt), cause, kind, correction, status,
                    ...(status === 'ERROR' && { errorType: errorType(type) }),
                    ...(status === 'MEASURED' && {
                        isWatchShown,
                        ...mapValues(rest, (value) => (typeof value === 'number' ? round(value) : numbers(value)))
                    })
                };
                if (pages[slot].visual) pages[slot].visual[1] = roundRatio(frame.visual[1]);
            },
            // gate and start: reasons of the policy, or null.
            recordTransition: (snapshot, { binding, gate, start }) => transitions.measured(since(createdAt),
                describeTransitionView(snapshot, { binding, gate: gate && reasonCode(gate), start })),
            recordMedia: (name) => transitions.media(since(createdAt), name),
            recordLive: (snapshot, { binding, gate, start }, detail) => transitions.compare(since(createdAt),
                describeTransitionView(snapshot, { binding, gate: gate && reasonCode(gate), start }), detail),
            startInput: () => input.start(since(createdAt)),
            stopInput: () => input.stop(since(createdAt)),
            isInputRecording: input.isRecording,
            exportCompact: (kind, envelope, limit) => exportCompact(exportReport(), kind, envelope, limit),
            exportReport,
            exportText: () => JSON.stringify(exportReport())
        };
    }

    const api = { SCHEMA, EVENTS, createDiagnostics };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewDiagnostics = api;
})(typeof window !== 'undefined' ? window : globalThis);
