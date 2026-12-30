// Trial build only: the corrections of the product (src/corrections.js) with a report
// of what they do, for the runtime that diagnostic/boot.js creates.
(function (window) {
    const { ADAPTER_OPTIONS, POLICIES, connectCorrections } = window.YouTubeNarrowViewCorrections;
    const column = window.YouTubeNarrowViewWatchColumnPolicy;
    const chat = window.YouTubeNarrowViewChatFitPolicy;
    const video = window.YouTubeNarrowViewFullscreenVideoPolicy;
    const { RIGHT, createControlReads } = window.YouTubeNarrowViewControlReads;
    const { createControlLog, exportLog } = window.YouTubeNarrowViewControlLog;
    const MEDIA_EVENTS = Object.freeze(['emptied', 'loadeddata', 'playing']);
    // What moves when the controls or their menu come and go.
    const MOVED_PARTS = Object.freeze(['bar', 'top', 'menu', 'volumePanel', 'popover']);
    const MOVED_BY = Object.freeze(['opacity', 'visibility', 'transform', 'bottom', 'width', 'margin-bottom']);
    // States of a correction that is still on its way, and those that tell of trouble.
    const IS_MOVING = /^WAITING|unconfirmed/;
    const IS_TROUBLE = /^(?:RELEASED|STOPPED|CONFLICT|FAILED|REJECTED|BLOCKED:waits-for-another)/;
    const IDLE_WITHIN_MS = 1000;
    const BY_SWIPE_MS = 1500; // a browser takes less to leave fullscreen
    const MENU_REST_MS = 600; // the page moves its levels for 270
    // To compare the page with and without the corrections, without another build. Off
    // means that every rule says no: what was written is taken back by the same way as
    // always, and everything is still measured. That is not the same as an extension
    // that is turned off, and is told apart from it. A reload turns them on again.
    // Between the two: only the places of the controls are off, and their size stays.
    const MODES = Object.freeze(['ON', 'SIZE_ONLY', 'OFF']);
    const MEANINGS = Object.freeze({
        ON: 'AS_THE_PRODUCT', SIZE_ONLY: 'WITHOUT_THE_PLACES_OF_THE_CONTROLS', OFF: 'CORRECTIONS_OFF_BUT_EXTENSION_RUNNING'
    });
    const PLACES = Object.freeze(['controlPlaces', 'panelButtons', 'seekAcross']);
    const { findCover, classifyPlaylistState, classifyInfoState } = window.YouTubeNarrowViewSidePanel;
    const { classifyChatState } = window.YouTubeNarrowViewChatState;
    let current = 'ON';
    const mode = () => current;
    const isOff = (name) => current === 'OFF' || (current === 'SIZE_ONLY' && PLACES.includes(name));
    const policies = Object.freeze(Object.fromEntries(Object.entries(POLICIES)
        .map(([name, findBlock]) => [name, (snapshot) => (isOff(name) ? 'comparison-off' : findBlock(snapshot))])));
    let chatFit = null;
    let readDetails = null;
    let readBeforePanel = null;
    let readMarks = null;
    let noteCost = null;
    let pageCompare = null;
    let exportAll = null;
    let note = null;
    let noteCause = null;
    let swipedAt = -Infinity; // the last swipe that this extension has judged to leave fullscreen
    window.YouTubeNarrowViewTrial = {
        // Observes as much as the product: more would repair what is looked for.
        adapterOptions: { ...ADAPTER_OPTIONS, watchesMore: false },
        policies,
        // The chat follows the keyboard, also when the page is scrolled meanwhile.
        needsScroll: () => Boolean(chatFit?.isFollowing()),
        readPages: () => pageCompare?.readNow(),
        readDetails: () => readDetails?.(),
        readBeforePanel: () => readBeforePanel?.(),
        noteCost: (kind, duration) => noteCost?.(kind, duration),
        // Between the runtime and what records it: how long its own work takes.
        timeProbe(probe) {
            let start = 0;
            return (name, detail) => {
                if (name === 'event') noteCause?.(detail);
                if (name === 'measure-start') start = window.performance.now();
                if (name === 'measured') noteCost?.('runtimeRead', window.performance.now() - start);
                return probe(name, detail);
            };
        },
        // The caller has to measure afterwards. Returns what is on now.
        nextMode() {
            readMarks?.(); // of the page as it has been until now
            current = MODES[(MODES.indexOf(current) + 1) % MODES.length];
            note?.('corrections', mode());
            return mode();
        },
        // purposes: some of layout, controls and transition, or menu or place.
        exportEvidence: (envelope, purposes) => exportAll(envelope, purposes),
        connect({ window: page, lifecycle, adapter, diagnostics, isOwnOverlay }) {
            // What came before a touch may matter for what becomes of it.
            const latest = { scroll: null, touchend: null };
            for (const type of Object.keys(latest)) {
                page.document.addEventListener(type, () => { latest[type] = page.performance.now(); }, { capture: true, passive: true });
            }
            const since = (type, now) => (latest[type] === null ? null : now - latest[type]);
            // Before the corrections, so that their decisions come after what they saw.
            let measured = null;
            const findStart = (snapshot) => (snapshot.fullscreen.state === 'DOCUMENT' ? video.findStartBlock(snapshot) : null);
            lifecycle.subscribe({
                result({ snapshot, eligibility }) {
                    measured = snapshot;
                    const { state, reason } = eligibility[video.FEATURE];
                    const gate = state === 'ELIGIBLE' ? null : reason;
                    diagnostics.recordTransition(snapshot, { binding: snapshot.targetBinding, gate, start: gate ? null : findStart(snapshot) });
                },
                release() { measured = null; }
            });
            for (const type of MEDIA_EVENTS) {
                page.document.addEventListener(type, ({ target }) => {
                    if (adapter.affectsGeometry(target)) diagnostics.recordMedia(type);
                }, { capture: true, passive: true });
            }
            // Asks the rules about the page as it is, and leaves the runtime alone.
            const compareLive = () => {
                if (!measured) return;
                const { domVideoId, ...readings } = adapter.read();
                const now = { ...measured, ...readings };
                const binding = domVideoId.status !== 'MEASURED' ? 'UNKNOWN' : domVideoId.value === measured.target.videoId ? 'MATCH' : 'MISMATCH';
                let gate = null;
                let start = null;
                try {
                    gate = binding === 'MATCH' ? policies[video.FEATURE](now) : `target-binding:${binding}`;
                    start = gate ? null : findStart(now);
                } catch {
                    gate = 'unreadable'; // something the rules need is gone; shown as such
                }
                const { pageInSync, framePending } = lifecycle.getStatus();
                const { state, reason, failedTrials, pending } = videoFit.getStatus();
                diagnostics.recordLive(now, { binding, gate, start }, {
                    pageInSync, framePending, correction: `${state}:${reason}`, failedTrials, timer: pending, marks: adapter.describeFitMarks()
                });
            };
            let lastSwipe = null;
            let uncorrected = null; // the page before the column was changed
            const corrections = connectCorrections({
                window: page, lifecycle, adapter,
                report: {
                    probe: diagnostics.probe,
                    beforeSettle: () => diagnostics.markNext('DELAYED'),
                    column: {
                        onRecheck: diagnostics.recordRecheck,
                        onStartCheck: (snapshot, reason) =>
                            diagnostics.recordStartCheck(column.describeStart(snapshot), reason),
                        onStage(stage, snapshot, reason, setting) {
                            if (stage === 'before') uncorrected = snapshot;
                            if (reason === 'controls-lost') {
                                const ids = column.findLostControls(uncorrected, snapshot);
                                diagnostics.recordLostControls(setting, ids, uncorrected.column.controls.boxes,
                                    snapshot.column.controls.boxes, adapter.describeControls(ids));
                            }
                            diagnostics.recordColumnStage(stage, snapshot, reason, {
                                fixed: adapter.readFixedBoxes(), clipped: adapter.readClippedRows(),
                                // Read before it is withdrawn.
                                ...(stage === 'after' && reason && { path: adapter.readColumnPath() })
                            }, setting);
                        }
                    },
                    chat: {
                        onStage: (stage, snapshot, reason) =>
                            diagnostics.recordChatStage(stage, snapshot, reason, adapter.readChatSpacing()),
                        onSample: (snapshot, isApplied, values) =>
                            diagnostics.recordChatSample(snapshot, isApplied, chat.isCovered(snapshot), values)
                    },
                    // How a touch in fullscreen was judged, how far it went, and what the browser said.
                    // Touches that began nothing look the same one after the other.
                    onSwipe(result, detail) {
                        const told = detail ? `${result} down:${detail.y} side:${detail.x} ms:${detail.ms}` : result;
                        if (detail || told !== lastSwipe) note?.('swipe', told);
                        lastSwipe = told;
                        if (result === 'swiped') swipedAt = page.performance.now();
                    },
                    onTap(type, event, hit, estimate) {
                        const now = page.performance.now();
                        diagnostics.recordTap(type, hit, now - event.timeStamp, {
                            point: [event.clientX, event.clientY], pointerId: event.pointerId,
                            sinceScroll: since('scroll', now), sinceTouch: since('touchend', now),
                            wait: estimate, isPrevented: () => event.defaultPrevented
                        });
                    }
                }
            });
            const { controller, videoFit, columnFit, entryWait } = corrections;
            chatFit = corrections.chatFit;
            const evidence = connectControls({ page, lifecycle, adapter, diagnostics, isOwnOverlay, corrections });
            pageCompare = page.YouTubeNarrowViewPageCompare.createPageCompare({
                window: page, lifecycle, adapter, record: diagnostics.recordPage,
                describeCorrection: () => {
                    const { state, reason } = columnFit.getStatus();
                    return `${state}:${reason}`;
                }
            });
            diagnostics.setEntryWait(entryWait.getStatus);
            const readBranding = (when) => diagnostics.recordBranding(when, adapter.describeBranding());
            // The panel would cover what a finger can reach on the picture.
            noteCost = evidence.cost;
            readBeforePanel = () => {
                evidence.sample('BEFORE_PANEL');
                evidence.timed('live', compareLive);
                evidence.timed('branding', () => readBranding('BEFORE_PANEL'));
            };
            readDetails = () => {
                diagnostics.recordDetailsView(adapter.describeParts());
                // Taken again only when the page has changed since.
                if (diagnostics.needsBranding()) readBranding('WHILE_OPEN');
            };
            page.document.addEventListener('load', ({ target }) => {
                if (adapter.isChatIframe(target)) diagnostics.recordChatLoad();
            }, { capture: true, passive: true });
            const { SETTLE_MS } = page.YouTubeNarrowViewSettledCorrection;
            diagnostics.setSampling(() => ({
                delayMs: SETTLE_MS, ...videoFit.getStatus(), column: columnFit.getStatus(), chat: chatFit.getStatus(),
                mutationReportFailures: controller.reportFailureCount()
            }));
        }
    };

    // The page and the controls of the player are read when something has happened anyway:
    // with a measurement, when the controls have come or gone, and before the panel covers
    // them. A touch is never held up by a reading: it is only noted. Asks for no
    // measurement and observes nothing more.
    function connectControls({ page, lifecycle, adapter, diagnostics, isOwnOverlay, corrections }) {
        const reads = createControlReads({ window: page, adapter, selectors: page.YouTubeNarrowViewAdapter.SELECTORS, isOwnOverlay });
        const layoutReads = page.YouTubeNarrowViewLayoutReads.createLayoutReads({ window: page, adapter, tools: reads.tools });
        const log = createControlLog();
        const now = () => Math.round(page.performance.now());
        const isInFullscreen = () => adapter.readFullscreenKind() !== 'NONE';
        const marks = Object.fromEntries(MODES.map((name) => [name, 'NOT_READ']));
        let layout = null;
        let signature = null;
        let target = null;
        let hasLeftFullscreen = false;
        let wasInFullscreen = false;
        let gates = {};
        let waiting = null; // the cause of the reading that is asked for
        let states = {};
        const failures = {}; // correction -> videos that it has failed on
        let shift = null;
        let panels = null;
        let seenTimer = null;
        let change = null; // { kind, t } of fullscreen, until the corrections are at rest
        note = (kind, detail) => log.note(now(), kind, detail);
        noteCause = log.cause;

        // A reading that fails is counted, and holds up nothing.
        function timed(kind, take) {
            const start = page.performance.now();
            try {
                return take();
            } catch {
                log.failed();
                return null;
            } finally {
                log.cost(kind, page.performance.now() - start);
            }
        }
        // Why each of these is applied or not, and on how many videos it has failed.
        const NAMES = {
            fullscreenChat: 'fullscreenChatFit', fullscreenPlaylist: 'playlistFit', fullscreenPanel: 'infoFit', fullscreenVideo: 'videoFit', fullscreenControls: 'controlsFit', fullscreenGrid: 'gridFit',
            panelBelow: 'belowFit', dragRest: 'dragRest', theatreChat: 'theatreFit', theatreVideo: 'theatreVideoFit', pageOrder: 'orderFit', watchColumn: 'columnFit', chatFit: 'chatFit', touchControls: 'touchFit', controlPlaces: 'placesFit', panelButtons: 'panelFit', seekAcross: 'acrossFit', liveBar: 'liveBar'
        };
        const ANYWHERE = ['dragRest', 'touchControls', 'controlPlaces'];
        const MENU = ['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider'];
        const IN_FULLSCREEN = ['panelBelow', 'fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'fullscreenControls', 'fullscreenGrid', 'panelButtons', 'seekAcross', 'liveBar'];
        // The copy has little room: only those that can work where the page is now.
        const isOfInterest = (name) => ANYWHERE.includes(name) || IN_FULLSCREEN.includes(name) === isInFullscreen();
        function describeCorrections() {
            const { features } = lifecycle.getStatus();
            // In one line: they are always there together.
            const describeMenu = (name) => {
                const status = corrections[name]?.getStatus();
                const told = !status ? 'NOT_CONNECTED' : status.state === 'APPLIED' ? 'APPLIED' : `${status.state}:${status.reason}`;
                return `${name} ${told}${features[name]?.failedVideos ? ` failed ${features[name].failedVideos}` : ''}`;
            };
            const settingsMenu = MENU.map(describeMenu).join(', ');
            return Object.assign(Object.fromEntries(Object.entries(NAMES).filter(([name]) => isOfInterest(name)).map(([name, key]) => {
                const status = corrections[key]?.getStatus();
                const { state, failedVideos } = features[name] ?? {};
                return [name, [status ? `${status.state}:${status.reason}` : 'NOT_CONNECTED', gates[name] ?? 'NOT_JUDGED',
                    ...(state !== 'CONNECTED' || failedVideos ? [`${state} on ${failedVideos}`] : [])].join(' | ')];
            })), { settingsMenu });
        }
        function describeMoment(cause) {
            const isFullscreen = isInFullscreen();
            if (wasInFullscreen && !isFullscreen) hasLeftFullscreen = true;
            wasInFullscreen = isFullscreen;
            return { t: now(), cause, mode: mode(), phase: hasLeftFullscreen ? 'AFTER_FS' : 'FIRST', corrections: describeCorrections() };
        }
        function sample(cause) {
            const head = timed('moment', () => describeMoment(cause));
            if (!head) return;
            timed('layout', () => log.recordLayout(head, layoutReads.read()));
            if (!wasInFullscreen) return;
            timed('controls', () => {
                signature = `${mode()}|${reads.readSignature()}`;
                log.recordControls(head, reads.read());
            });
        }
        // To read everything takes longer than the runtime itself, and several corrections
        // change one after the other. So it is done once, when the page has nothing to do.
        function sampleLater(cause) {
            if (waiting) return;
            waiting = cause;
            const take = () => {
                const asked = waiting;
                waiting = null;
                if (asked) sample(asked); // or the panel has been faster
            };
            if (page.requestIdleCallback) page.requestIdleCallback(take, { timeout: IDLE_WITHIN_MS });
            else take();
        }
        // What went wrong on the way is not in a later reading: which correction was taken
        // back or held up, why, and whether that counted as a failure of its own.
        function followStates() {
            const { features } = lifecycle.getStatus();
            const next = {};
            for (const [name, key] of [...Object.entries(NAMES).filter(([name]) => isOfInterest(name)), ...MENU.map((name) => [name, name])]) {
                const status = corrections[key]?.getStatus();
                next[name] = status ? `${status.state}:${status.reason}` : 'NOT_CONNECTED';
                const failed = features[name]?.failedVideos ?? 0;
                if (failed !== (failures[name] ?? 0)) note(name, `failed_on ${failed} ${features[name].state}`);
                failures[name] = failed;
            }
            for (const [name, state] of Object.entries(next)) {
                if (states[name] !== state && IS_TROUBLE.test(state)) note(name, state);
            }
            states = next;
            if (!change || Object.values(next).some((state) => IS_MOVING.test(state))) return;
            log.cost(`${change.kind}ToRest`, page.performance.now() - change.t);
            change = null;
        }
        // Which panel was seen beside the player, what each of them was taken for, and whether the
        // page was already that of the video in the address. Only when it changes.
        function followPanels(snapshot) {
            if (snapshot.fullscreen.state === 'NONE') { panels = null; return; }
            const next = timed('panels', () => [
                `cover:${findCover(snapshot).name ?? 'none'}`, `chat:${classifyChatState(snapshot)}`, `list:${classifyPlaylistState(snapshot)}`,
                `info:${classifyInfoState(snapshot)}`, `video:${snapshot.targetBinding}`
            ].join(' '));
            if (next && next !== panels) {
                note('panels', next);
                seenTimer?.();
                seenTimer = lifecycle.after(lifecycle.guard(() => {
                    seenTimer = null;
                    readSeen();
                }), MENU_REST_MS);
            }
            panels = next;
        }
        const watch = (type, listener) => page.document.addEventListener(type, (event) => {
            try {
                listener(event);
            } catch {
                log.failed();
            }
        }, { capture: true, passive: true });

        lifecycle.subscribe({
            context({ targetKey }) {
                if (target !== null && targetKey !== target) note('page', 'OTHER_VIDEO_OR_PAGE');
                target = targetKey;
            },
            result({ snapshot, eligibility }) {
                const { fullscreen, clientViewport, elements } = snapshot;
                followPanels(snapshot);
                gates = Object.fromEntries(Object.keys(NAMES).map((name) => [name, `${eligibility[name].state}:${eligibility[name].reason}`]));
                // Again only when another arrangement is likely.
                const widthOf = (name) => Math.round(elements[name].rect?.width ?? -1);
                const next = JSON.stringify([fullscreen.state, clientViewport.width, clientViewport.height, elements.nativeChat.status, elements.playlist.status,
                    ...['player', 'video', 'nativeChat'].map(widthOf), mode(), Object.values(describeCorrections())]);
                followStates();
                if (next !== layout) sampleLater('MEASUREMENT');
                layout = next;
            }
        });
        // Several parts move for one coming or going; the first one is enough.
        watch('transitionend', ({ target: moved, propertyName }) => {
            if (!MOVED_BY.includes(propertyName) || !isInFullscreen() || !MOVED_PARTS.includes(reads.nameOf(moved))) return;
            if (signature !== `${mode()}|${reads.readSignature()}`) sampleLater('CONTROLS_MOVED');
        });
        let leaveTimer = null;
        let shiftTimer = null;
        watch('fullscreenchange', () => {
            change = { kind: isInFullscreen() ? 'enter' : 'exit', t: page.performance.now() };
            // Whether that was the swipe of this extension, or the page, a button or the browser.
            note('fullscreen', change.kind === 'enter' ? 'enter' : `exit by:${change.t - swipedAt < BY_SWIPE_MS ? 'narrow-view' : 'page-or-browser'}`);
            // After fullscreen: whether everything is back in its place, once the browser has come to rest.
            leaveTimer?.();
            leaveTimer = change.kind === 'enter' ? null : lifecycle.after(lifecycle.guard(() => {
                leaveTimer = null;
                readShift();
            }), MENU_REST_MS);
        });
        // How long the page could not answer, whoever was the reason.
        if (page.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
            new page.PerformanceObserver((list) => list.getEntries().forEach(({ duration }) => {
                log.cost('longtask', duration);
                log.slow(now(), Math.round(duration));
            })).observe({ entryTypes: ['longtask'] });
        }
        // The menu closes with the touch on this panel, so it is read by itself: once, when a touch
        // on it or on its button has had its effect and the levels have come to rest.
        let menuTimer = null;
        watch('click', ({ target: clicked }) => {
            if (!['settings', 'menu'].includes(reads.nameOf(clicked))) return;
            menuTimer?.();
            menuTimer = lifecycle.after(lifecycle.guard(() => {
                menuTimer = null;
                timed('settingsMenu', () => {
                    const reading = reads.readSettings();
                    if (!reading) return;
                    const { clientWidth, clientHeight } = page.document.documentElement;
                    log.recordMenu([mode(), isInFullscreen() ? 'FS' : 'PAGE', clientWidth < clientHeight ? 'UPRIGHT' : 'SIDE', reading.level].join('|'),
                        { ...reading, corrections: describeCorrections().settingsMenu });
                });
            }), MENU_REST_MS);
        });
        // The button that opens the menu and closes it, at the moments that tell what became of it:
        // just after each, some time later, and when the controls have come back after they were
        // hidden. Only while a menu has been opened: nothing is read for any other touch.
        let menuPhase = null; // { isOpen, isHidden } of the last look
        let isAfterMenu = false;
        const recordButton = (moment) => timed('menuButton', () => {
            const { clientWidth, clientHeight } = page.document.documentElement;
            log.recordButton([isInFullscreen() ? 'FS' : 'PAGE', clientWidth < clientHeight ? 'UPRIGHT' : 'SIDE', moment].join('|'), { t: now(), ...reads.readMenuButton() });
        });
        const followButton = (isAtRest) => {
            const next = timed('menuPhase', reads.readMenuPhase);
            if (!next) return;
            const isTurned = next.isOpen !== Boolean(menuPhase?.isOpen);
            if (isTurned) {
                isAfterMenu = true;
                note('menu', next.isOpen ? 'open' : 'closed');
                recordButton(next.isOpen ? 'OPENED' : 'CLOSED');
            } else if (isAfterMenu && !next.isOpen && menuPhase.isHidden && !next.isHidden) {
                recordButton('SHOWN_AGAIN');
            }
            if (isAtRest && isAfterMenu) recordButton(next.isOpen ? 'OPEN_AT_REST' : next.isHidden ? 'CLOSED_AND_HIDDEN' : 'CLOSED_AT_REST');
            menuPhase = next;
        };
        let buttonTimer = null;
        watch('touchend', ({ target: touched }) => {
            if (isOwnOverlay(touched) || !adapter.resolve('player')?.element?.contains(touched)) return;
            buttonTimer?.();
            const look = () => followButton(false);
            if (page.requestIdleCallback) page.requestIdleCallback(look, { timeout: IDLE_WITHIN_MS });
            else look();
            buttonTimer = lifecycle.after(lifecycle.guard(() => {
                buttonTimer = null;
                followButton(true);
            }), MENU_REST_MS);
        });
        // The browser has taken the finger over: what the page began with it gets no end.
        watch('pointercancel', ({ target: touched, pointerType }) => {
            if (pointerType === 'touch' && adapter.resolve('player')?.element?.contains(touched)) note('touch-taken', isInFullscreen() ? 'FS' : 'PAGE');
        });
        watch('click', ({ target: clicked }) => {
            if (isInFullscreen() && !isOwnOverlay(clicked)) note('click', reads.nameOf(clicked));
        });

        // Whether the panel is really seen. Read at rest after what can change that, noted only
        // when it has: a long time of playing leaves nothing here.
        let seen = null;
        const readSeen = () => {
            const next = isInFullscreen() ? timed('panel', reads.readPanel) : null;
            if (next && next !== seen) note('panel', next);
            seen = next;
        };

        // Where a finger has come down, as the name of a part, and what the bar did for it.
        let lastTouch = null;
        let seekTimer = null;
        let isSeeking = false;
        const noteSeek = () => note('seek', timed('seek', reads.readSeek));
        watch('touchstart', (event) => {
            if (isOwnOverlay(event.target)) return;
            const isOnBar = reads.isOnSeekBar(event.target);
            const told = `${isInFullscreen() ? 'FS' : 'PAGE'} on:${isOnBar ? 'seek-bar' : reads.nameOf(event.target)} fingers:${event.touches?.length ?? 1}`;
            if ((isInFullscreen() || isOnBar) && told !== lastTouch) note('touch', told);
            lastTouch = told;
            // Also what closes the strip of pictures: what the page leaves behind is seen after that.
            isSeeking = isOnBar || reads.isStripOpen();
        });
        watch('touchend', () => {
            if (!isSeeking) return;
            isSeeking = false;
            seekTimer?.();
            noteSeek();
            seekTimer = lifecycle.after(lifecycle.guard(() => {
                seekTimer = null;
                noteSeek();
                readSeen();
            }), MENU_REST_MS);
        });

        // A swipe in fullscreen: where everything is when the finger has gone, and once more
        // when the browser may have come to rest. Only what differs from the last time.
        const readShift = () => timed('shift', () => {
            const next = reads.readShift();
            if (next !== shift) note('shift', next);
            shift = next;
        });
        watch('touchend', () => {
            if (!isInFullscreen()) return;
            shiftTimer?.();
            sampleShift();
            shiftTimer = lifecycle.after(lifecycle.guard(() => {
                shiftTimer = null;
                readShift();
            }), MENU_REST_MS);
        });
        function sampleShift() {
            if (page.requestIdleCallback) page.requestIdleCallback(readShift, { timeout: IDLE_WITHIN_MS });
            else readShift();
        }

        readMarks = () => timed('marks', () => { marks[mode()] = reads.readOwnMarks(); });
        exportAll = (envelope, purposes) => {
            readMarks();
            return exportLog(log, {
                ...envelope,
                mode: mode(), meaning: MEANINGS[mode()],
                ...(purposes.some((name) => ['gesture', 'seek'].includes(name)) && {
                    now: { swipeExit: corrections.swipeExit?.getStatus() ?? null, seek: timed('seek', reads.readSeek) }
                }),
                ...(purposes.includes('panel') && { now: { panel: timed('panel', reads.readPanel), judged: panels, corrections: describeCorrections() } }),
                marksLeft: marks, input: reads.readInput(), seekBar: timed('seekBar', reads.readBarWidth)
            }, { purposes, right: RIGHT, exportTransition: (limit) => diagnostics.exportCompact('transition', {}, limit) });
        };
        const takeNow = (cause) => {
            waiting = null;
            sample(cause);
        };
        return { sample: takeNow, timed, cost: log.cost };
    }
})(window);
