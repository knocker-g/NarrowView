// Every correction there is, and how they are connected to one runtime. The product
// (content.js) and the trial build (trial/trial.js) both use this, so that what was
// tried on a device is what ships. Those named fullscreen… work in fullscreen, those of the
// controls for a finger everywhere, the others outside of fullscreen.
//
// Each one is loaded and connected on its own. One that cannot be is told in the
// console and left out until the page is reloaded; the others work without it.
(function (global) {
    function take(file, name) {
        const part = typeof require === 'function' ? require(file) : global[`YouTubeNarrowView${name}`];
        if (!part) throw new Error(`missing:${name}`);
        return part;
    }
    // Nothing can be corrected, or undone, without these two.
    const { createLedger } = take('./mutation-ledger.js', 'MutationLedger');
    const { createMutationController } = take('./mutation-controller.js', 'MutationController');

    const TAP_EVENTS = Object.freeze(['pointerdown', 'pointercancel', 'click']);
    const DETAILS = Object.freeze(['titleText', 'channelRow', 'detailsCard', 'descriptionToggle', 'chatCard', 'chatToggle']);
    // What the adapter has to read for them.
    const ADAPTER_OPTIONS = Object.freeze({ readsColumn: true, readsChat: true, readsDetails: true, readsFullscreen: true, readsTouch: true, readsTheatre: true });

    const TOUCH = Object.freeze(['touchControls', 'openControls', 'buttonHints', 'theatreButton', 'expandButton']);
    const MENU = Object.freeze(['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider']);
    const THEATRE = Object.freeze(['theatreChat', 'theatreVideo']);
    const ANYWHERE = Object.freeze(['NONE', 'DOCUMENT']); // on the normal page and in fullscreen

    const findOutOfScopeFor = (kinds) => ({ fullscreen }) => (kinds.includes(fullscreen) ? null : `fullscreen-${fullscreen}`);

    // load() returns { policy, connect(connections, report) }, or throws when a part of
    // this feature is missing.
    function describeFeature(name, load) {
        try {
            const { policy, connect } = load();
            if (typeof policy?.findBlock !== 'function') throw new Error(`no-policy:${name}`);
            return { name, policy, connect };
        } catch {
            return { name, policy: null, connect: null }; // told when it should be connected
        }
    }

    // The same procedure for all that have only rules of their own.
    function describeCorrection(name, findPolicy, describeReport, fullscreen = 'NONE') {
        return describeFeature(name, () => {
            const { createSettledCorrection } = take('./settled-correction.js', 'SettledCorrection');
            const policy = findPolicy();
            return {
                policy,
                connect: (connections, report) => createSettledCorrection({
                    ...connections, feature: name, policy, findOutOfScope: findOutOfScopeFor([fullscreen].flat()), ...describeReport(report)
                })
            };
        });
    }
    const reportDetails = (name) => ({ probe }) => ({
        probe: probe && ((detail) => probe('watch-details', { feature: name, ...detail }))
    });

    const reportNothing = () => ({}); // their state is read where it is of interest

    // In the order in which they are connected, and hear of a measurement.
    const FEATURES = Object.freeze([
        // Those in fullscreen are in the order in which one leads to the next: whether a panel is
        // beside the player or below it goes by how the screen is held, the player goes
        // by the panel beside it, the picture and the row of buttons go by the player, and the button
        // between the groups by the row. None is needed by another.
        describeCorrection('panelBelow', () => take('./panel-below-policy.js', 'PanelBelowPolicy'), reportNothing, ANYWHERE),
        // Nothing below is where it belongs while the whole page is moved.
        describeCorrection('dragRest', () => take('./drag-rest-policy.js', 'DragRestPolicy'), reportNothing, ANYWHERE),
        describeCorrection('fullscreenChat', () => take('./fullscreen-chat-policy.js', 'FullscreenChatPolicy'),
            reportNothing, 'DOCUMENT'),
        describeCorrection('fullscreenPlaylist', () => take('./fullscreen-playlist-policy.js', 'FullscreenPlaylistPolicy'),
            reportNothing, 'DOCUMENT'),
        describeCorrection('fullscreenPanel', () => take('./fullscreen-panel-policy.js', 'FullscreenPanelPolicy'),
            reportNothing, 'DOCUMENT'),
        describeFeature('fullscreenVideo', () => {
            const policy = take('./fullscreen-video-policy.js', 'FullscreenVideoPolicy');
            const { createFullscreenVideo } = take('./fullscreen-video.js', 'FullscreenVideo');
            return { policy, connect: (connections, { probe }) => createFullscreenVideo({ ...connections, policy, probe }) };
        }),
        // How large the buttons are and which are shown goes by the player alone.
        ...TOUCH.map((name) => describeCorrection(name,
            () => take('./touch-controls-policy.js', 'TouchControlsPolicy').POLICIES.find(({ FEATURE }) => FEATURE === name),
            reportNothing, ANYWHERE)),
        // Where they are goes by the player too. What is above the row and beside it follows.
        describeCorrection('controlPlaces', () => take('./control-places-policy.js', 'ControlPlacesPolicy').POLICIES[0],
            reportNothing, ANYWHERE),
        describeCorrection('panelButtons', () => take('./control-places-policy.js', 'ControlPlacesPolicy').POLICIES[1],
            reportNothing, 'DOCUMENT'),
        // Below all of them, from one end of the screen to the other.
        describeCorrection('seekAcross', () => take('./seek-across-policy.js', 'SeekAcrossPolicy'), reportNothing, 'DOCUMENT'),
        // While the page shows what is at the place of a finger on the bar.
        describeFeature('seekPreview', () => {
            const policy = take('./seek-preview.js', 'SeekPreview');
            return { policy, connect: (connections, { onPreview }) => policy.createSeekPreview({ ...connections, onPreview }) };
        }),
        // Marks for a menu that is not open yet. The slider of the volume goes by the places.
        ...MENU.map((name) => describeCorrection(name,
            () => take('./settings-menu-policy.js', 'SettingsMenuPolicy').POLICIES.find(({ FEATURE }) => FEATURE === name),
            reportNothing, ANYWHERE)),
        describeCorrection('fullscreenControls', () => take('./fullscreen-controls-policy.js', 'FullscreenControlsPolicy'),
            reportNothing, 'DOCUMENT'),
        describeCorrection('fullscreenGrid', () => take('./fullscreen-grid-policy.js', 'FullscreenGridPolicy'),
            reportNothing, 'DOCUMENT'),
        // Chat and player below each other come before what fits them to the screen.
        ...THEATRE.map((name) => describeCorrection(name,
            () => take('./theatre-chat-policy.js', 'TheatreChatPolicy').POLICIES.find(({ FEATURE }) => FEATURE === name),
            reportNothing, name === 'theatreChat' ? ANYWHERE : 'NONE')),
        describeCorrection('pageOrder', () => take('./page-order-policy.js', 'PageOrderPolicy'), reportNothing),
        describeCorrection('watchColumn', () => take('./watch-column-policy.js', 'WatchColumnPolicy'), ({ probe, column }) => ({
            ...column, probe: probe && ((detail) => probe('watch-column', detail))
        })),
        describeFeature('chatFit', () => {
            const policy = take('./chat-fit-policy.js', 'ChatFitPolicy');
            const { createChatFit } = take('./chat-fit.js', 'ChatFit');
            return { policy, connect: (connections, { chat, probe }) => createChatFit({ ...connections, ...chat, policy, probe }) };
        }),
        ...DETAILS.map((name) => describeCorrection(name,
            () => take('./watch-details-policy.js', 'WatchDetailsPolicy').POLICIES.find(({ FEATURE }) => FEATURE === name),
            reportDetails(name))),
        describeCorrection('landscapeCards', () => take('./landscape-cards-policy.js', 'LandscapeCardsPolicy'), reportDetails('landscapeCards')),
        describeFeature('entryWait', () => {
            const policy = take('./entry-wait.js', 'EntryWait');
            return { policy, connect: (connections, report) => connectEntryWait(policy, connections, report) };
        }),
        // Writes nothing.
        describeFeature('swipeExit', () => {
            const policy = take('./swipe-exit.js', 'SwipeExit');
            return { policy, connect: (connections, { onSwipe }) => policy.createSwipeExit({ ...connections, onSwipe }) };
        })
    ]);
    // What the lifecycle has to decide. Without a policy a feature is never eligible.
    const POLICIES = Object.freeze(Object.fromEntries(
        FEATURES.filter(({ policy }) => policy).map(({ name, policy }) => [name, policy.findBlock])));

    // Only listens: nothing is stopped, and what has been touched is told as one word.
    function connectEntryWait({ createEntryWait }, connections, { onTap }) {
        const { window, lifecycle, adapter } = connections;
        const entryWait = createEntryWait(connections);
        for (const type of TAP_EVENTS) {
            lifecycle.listen(window.document, type, (event) => {
                const hit = adapter.describeTap(event);
                const estimate = entryWait.tapped(type, hit.on,
                    { pointerId: event.pointerId, isTouch: event.pointerType === 'touch' });
                if (onTap) lifecycle.report(() => onTap(type, event, hit, estimate));
            }, { capture: true, passive: true });
        }
        return entryWait;
    }

    // The adapter as the features get it: what it throws is remembered as such.
    function watchReadings(adapter, errors) {
        const watch = (read) => (...args) => {
            try {
                return read(...args);
            } catch (error) {
                errors.add(Object(error));
                throw error;
            }
        };
        return Object.fromEntries(Object.entries(adapter).map(([name, read]) => [name, watch(read)]));
    }

    // report is for diagnosis; the product passes none. probe(name, detail) and
    // beforeSettle() hear of all corrections, column and chat hold the callbacks of
    // those two, onTap(type, event, hit, estimate) follows what the user does, and
    // onSwipe(result, detail) how a touch in fullscreen was judged, onPreview(state, reason)
    // when the panel stands back for the page's preview.
    // A feature that could not be connected is null in the result.
    function connectCorrections({ window, lifecycle, adapter, report = {} }) {
        const { probe = null, beforeSettle = null, onTap = null, onSwipe = null, onPreview = null, column = {}, chat = {} } = report;
        const scopes = new Map();
        const readingErrors = new WeakSet();
        const readings = watchReadings(adapter, readingErrors);
        const controller = createMutationController({
            lifecycle, adapter, createLedger, probe, standing: FEATURES.filter(({ policy }) => policy?.isStanding || policy?.staysForNextVideo).map(({ name }) => name), onFailure: (name) => scopes.get(name)?.noteFailure()
        });
        const connected = {};
        for (const { name, connect } of FEATURES) {
            const scope = lifecycle.createScope(name, {
                undo: () => { if (controller.isApplied(name)) controller.cleanup(name); },
                isReadingError: (error) => readingErrors.has(error)
            });
            scopes.set(name, scope);
            try {
                if (!connect) throw new Error('not-loaded');
                connected[name] = connect({ window, lifecycle: scope, adapter: readings, controller, beforeSettle }, { probe, onTap, onSwipe, onPreview, column, chat });
            } catch {
                connected[name] = null;
                scope.abandon(); // which tells it
            }
        }
        const { fullscreenVideo: videoFit, watchColumn: columnFit, chatFit, entryWait } = connected;
        const { fullscreenChat: fullscreenChatFit, fullscreenPlaylist: playlistFit, fullscreenPanel: infoFit, pageOrder: orderFit, fullscreenControls: controlsFit, fullscreenGrid: gridFit } = connected;
        const { touchControls: touchFit, controlPlaces: placesFit, panelButtons: panelFit, seekAcross: acrossFit, seekPreview, swipeExit, theatreChat: theatreFit, theatreVideo: theatreVideoFit } = connected;
        const { menuLook, menuOrder, menuColumns, menuSheet, menuCentre, menuOutside, menuClose, volumeSlider, panelBelow: belowFit, dragRest } = connected;
        return { controller, belowFit, dragRest, fullscreenChatFit, playlistFit, infoFit, orderFit, videoFit, touchFit, placesFit, panelFit, acrossFit, seekPreview, swipeExit, controlsFit, gridFit, theatreFit, theatreVideoFit, columnFit, chatFit, entryWait, menuLook, menuOrder, menuColumns, menuSheet, menuCentre, menuOutside, menuClose, volumeSlider };
    }

    const api = { ADAPTER_OPTIONS, POLICIES, connectCorrections };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewCorrections = api;
})(typeof window !== 'undefined' ? window : globalThis);
