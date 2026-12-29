// Per-feature capability derived from one snapshot. No DOM access, no policy.
// SUPPORTED only means the required geometry was readable; it is not permission
// to change the page. UNKNOWN and UNSUPPORTED must always mean no change.
(function (global) {
    const CAPABILITY = Object.freeze({
        SUPPORTED: 'SUPPORTED',
        UNSUPPORTED: 'UNSUPPORTED',
        UNKNOWN: 'UNKNOWN'
    });
    // ELIGIBLE needs a policy, which the caller has to pass in.
    const ELIGIBILITY = Object.freeze({
        ELIGIBLE: 'ELIGIBLE', BLOCKED: 'BLOCKED', NOT_IMPLEMENTED: 'NOT_IMPLEMENTED'
    });
    // Features that work in fullscreen; all others belong to the normal page.
    const FULLSCREEN_FEATURES = Object.freeze(['fullscreenChat', 'fullscreenPlaylist', 'fullscreenPanel', 'fullscreenVideo', 'panelButtons', 'seekAcross', 'liveBar', 'fullscreenControls', 'fullscreenGrid', 'swipeExit']);
    const DETAILS_FEATURES = Object.freeze(['titleText', 'channelRow', 'detailsCard', 'descriptionToggle', 'chatCard', 'chatToggle', 'entryWait', 'landscapeCards']);
    // Normal-page features that do not use the shared width threshold.
    const WATCH_FEATURES = Object.freeze(['theatreVideo', 'pageOrder', 'watchColumn', 'chatFit', ...DETAILS_FEATURES]);
    // The controls of the player, for a finger: on the normal page and in fullscreen.
    const TOUCH_FEATURES = Object.freeze(['touchControls', 'openControls', 'buttonHints', 'theatreButton', 'expandButton', 'controlPlaces']);
    // Before the page is arranged like that, wherever that happens.
    const STANDING_FEATURES = Object.freeze(['theatreChat', 'panelBelow', 'dragRest']);
    // The settings menu and the slider of the volume. Marks for what is not open yet.
    const MENU_FEATURES = Object.freeze(['menuLook', 'menuOrder', 'menuColumns', 'menuSheet', 'menuCentre', 'menuOutside', 'menuClose', 'volumeSlider']);
    const ABSENT = ['MISSING', 'NOT_RENDERED'];

    // What a feature needs observed besides the player, the picture and the chat. When it
    // could not be found out what to observe, its changes would go unnoticed.
    const IN_COLUMN = ['column', 'details'];
    const WATCHED = Object.freeze({
        fullscreenChat: ['chatPanel'],
        fullscreenPlaylist: ['playlistPanel', 'playlist'],
        fullscreenPanel: ['infoPanel'],
        pageOrder: ['playlist'],
        panelButtons: ['playerControls', 'playlistButton'],
        seekAcross: ['playerControls', 'infoPanel'],
        liveBar: ['playerControls', 'infoPanel'],
        fullscreenControls: ['playerControls'],
        fullscreenGrid: ['playerControls'],
        watchColumn: [...IN_COLUMN, 'controls', 'header'],
        chatFit: ['playlist'],
        titleText: [...IN_COLUMN, 'title'],
        channelRow: [...IN_COLUMN, 'channel', 'controls'],
        detailsCard: [...IN_COLUMN, 'description'],
        descriptionToggle: [...IN_COLUMN, 'description', 'descriptionToggle'],
        chatCard: [...IN_COLUMN, 'chatToggle'],
        chatToggle: [...IN_COLUMN, 'chatToggle'],
        entryWait: [...IN_COLUMN, 'chatEntry', 'entryToggle'],
        landscapeCards: [...IN_COLUMN, 'description', 'chatEntry', 'entryToggle']
    });

    // A judgement that threw, as a fixed code: the raw error may contain page data. It is
    // a fault of the program, as what could not be read has a status that is judged.
    const FAULTS = Object.freeze({ evaluation: 'evaluation-error', policy: 'policy-error' });

    const result = (state, reason) => ({ state, reason });
    const supported = () => result(CAPABILITY.SUPPORTED, 'geometry-available');

    function firstUnmeasured(readings) {
        const entry = Object.entries(readings).find(([, reading]) => reading?.status !== 'MEASURED');
        return entry
            ? result(CAPABILITY.UNKNOWN, `${entry[0]}:${entry[1]?.status ?? 'UNAVAILABLE'}`)
            : null;
    }

    const EVALUATORS = {
        watchOverflow: ({ layoutViewport, overflow }) =>
            firstUnmeasured({ layoutViewport, documentOverflow: overflow.document }) ?? supported(),

        playerLayout: ({ layoutViewport, elements }) =>
            firstUnmeasured({ layoutViewport, player: elements.player, video: elements.video }) ?? supported(),

        detailsLayout: ({ layoutViewport, elements }) =>
            firstUnmeasured({ layoutViewport, details: elements.details }) ?? supported(),

        // A video without chat is normal, so absence is a definite answer for
        // this snapshot. It is re-evaluated when the DOM changes.
        nativeChatGeometry: ({ layoutViewport, visualViewport, scroll, elements }) => {
            if (ABSENT.includes(elements.nativeChat.status)) {
                return result(CAPABILITY.UNSUPPORTED, `nativeChat:${elements.nativeChat.status}`);
            }
            // A missing VisualViewport API has a defined fallback (layout viewport).
            const visual = visualViewport.status === 'UNAVAILABLE' ? {} : { visualViewport };
            return firstUnmeasured({ layoutViewport, ...visual, scroll, nativeChat: elements.nativeChat }) ??
                supported();
        },

        // Absence is definite only when the URL does not ask for a playlist.
        playlistLayout: ({ layoutViewport, elements, target }) => {
            if (!target.listId && ABSENT.includes(elements.playlist.status)) {
                return result(CAPABILITY.UNSUPPORTED, `playlist:${elements.playlist.status}`);
            }
            return firstUnmeasured({ layoutViewport, playlist: elements.playlist }) ?? supported();
        },

        fullscreenChat: ({ clientViewport, elements, fullscreen, stage }) => {
            if (fullscreen.state === 'NONE') return result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE');
            const absent = ['nativeChat', 'chatPanel'].find((name) => ABSENT.includes(elements[name]?.status));
            if (absent) return result(CAPABILITY.UNSUPPORTED, `${absent}:${elements[absent].status}`);
            return firstUnmeasured({
                fullscreen, clientViewport, player: elements.player, nativeChat: elements.nativeChat, chatPanel: elements.chatPanel,
                chatVisible: stage?.chatVisible
            }) ?? supported();
        },

        fullscreenPlaylist: ({ clientViewport, elements, fullscreen, stage }) => {
            if (fullscreen.state === 'NONE') return result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE');
            const absent = ['playlist', 'playlistPanel'].find((name) => ABSENT.includes(elements[name]?.status));
            if (absent) return result(CAPABILITY.UNSUPPORTED, `${absent}:${elements[absent].status}`);
            return firstUnmeasured({
                fullscreen, clientViewport, player: elements.player, playlist: elements.playlist, playlistPanel: elements.playlistPanel,
                playlistStage: stage?.playlist
            }) ?? supported();
        },

        fullscreenPanel: ({ clientViewport, elements, fullscreen, stage }) => {
            if (fullscreen.state === 'NONE') return result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE');
            const { infoPanel } = elements;
            if (ABSENT.includes(infoPanel?.status)) return result(CAPABILITY.UNSUPPORTED, `infoPanel:${infoPanel.status}`);
            return firstUnmeasured({ fullscreen, clientViewport, player: elements.player, infoPanel, infoStage: stage?.info }) ?? supported();
        },

        // Any of the panels is enough, and one that cannot be read does not matter while
        // another one can: which of them is open is up to its policy.
        fullscreenVideo: ({ clientViewport, elements, fullscreen, stage }) => {
            if (fullscreen.state === 'NONE') return result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE');
            const isChat = elements.nativeChat.status === 'MEASURED';
            const isPlaylist = !isChat && stage?.playlist?.status === 'MEASURED';
            const isInfo = !isChat && !isPlaylist && stage?.info?.status === 'MEASURED';
            if (!isPlaylist && !isInfo && ABSENT.includes(elements.nativeChat.status)) {
                return result(CAPABILITY.UNSUPPORTED, `nativeChat:${elements.nativeChat.status}`);
            }
            return firstUnmeasured({
                fullscreen, clientViewport, player: elements.player, video: elements.video,
                ...(isPlaylist ? { playlist: elements.playlist } : isInfo ? { infoPanel: elements.infoPanel } : { nativeChat: elements.nativeChat }), videoStyle: stage?.video
            }) ?? supported();
        },

        // They need no chat: any panel beside the player has the same effect.
        fullscreenControls: (snapshot) => requireControls(snapshot, ['controlBar', 'controlRow', 'leftControls', 'rightControls']),
        // The button itself can be hidden for a while, which its policy knows about.
        fullscreenGrid: (snapshot) => requireControls(snapshot, ['controlBar', 'gridButtons', 'rightControls']),

        touchControls: requireTouch,
        openControls: requireTouch,
        buttonHints: requireTouch,
        theatreButton: requireTouch,
        expandButton: requireTouch,
        controlPlaces: requireTouch,
        ...Object.fromEntries(MENU_FEATURES.map((name) => [name, requireTouch])),
        // Neither of the two buttons has to be there, which its rules know about.
        panelButtons: (snapshot) => (snapshot.fullscreen.state === 'NONE' ? result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE')
            : requireTouch(snapshot)),

        // Which panel is open is up to its rules.
        seekAcross: (snapshot) => (snapshot.fullscreen.state === 'NONE' ? result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE')
            : requireTouch(snapshot)),
        liveBar: (snapshot) => (snapshot.fullscreen.state === 'NONE' ? result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE')
            : requireTouch(snapshot)),
        // It changes nothing, and asks for the player under the finger itself.
        swipeExit: ({ elements, fullscreen, touchControls }) => (fullscreen.state === 'NONE' ? result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE')
            : firstUnmeasured({ fullscreen, touchControls, player: elements.player }) ?? supported()),

        // The mark is for the watch page, with any video or none that can be measured.
        theatreChat: ({ clientViewport, theatre }) => firstUnmeasured({ theatre, clientViewport }) ?? supported(),
        // The same for any panel in fullscreen: the mark is there before one is open.
        panelBelow: ({ clientViewport, theatre }) => firstUnmeasured({ theatre, clientViewport }) ?? supported(),
        // The page tells by a class that it is moved. Nothing else is asked for.
        dragRest: ({ fullscreen, drag }) => firstUnmeasured({ fullscreen, drag }) ?? supported(),
        theatreVideo: ({ clientViewport, elements, stage, theatre }) => firstUnmeasured({
            theatre, clientViewport, player: elements.player, video: elements.video, videoStyle: stage?.video
        }) ?? supported(),

        // Neither chat nor playlist has to be there, which its rules know about.
        pageOrder: ({ clientViewport, elements, pageOrder, theatre }) =>
            firstUnmeasured({ pageOrder, theatre, clientViewport, player: elements.player }) ?? supported(),

        // The column is read only where a feature needs it, not in the product.
        watchColumn: ({ clientViewport, scroll, elements, overflow, column }) => firstUnmeasured({
            column, clientViewport, scroll, documentOverflow: overflow.document,
            watchRootOverflow: overflow.watchRoot, player: elements.player, video: elements.video
        }) ?? supported(),

        // The same for the space around the chat.
        chatFit: ({ clientViewport, visualViewport, scroll, elements, chatStack, stage }) => {
            if (ABSENT.includes(elements.nativeChat.status)) {
                return result(CAPABILITY.UNSUPPORTED, `nativeChat:${elements.nativeChat.status}`);
            }
            return firstUnmeasured({
                chatStack, clientViewport, visualViewport, scroll,
                player: elements.player, nativeChat: elements.nativeChat, chatVisible: stage?.chatVisible
            }) ?? supported();
        },

        // The same for the parts of the details and of the closed chat.
        titleText: (snapshot) => requirePart(snapshot, 'title'),
        channelRow: (snapshot) => requirePart(snapshot, 'channel'),
        detailsCard: (snapshot) => requirePart(snapshot, 'detailsBox'),
        descriptionToggle: (snapshot) => requirePart(snapshot, 'descriptionToggle'),
        chatCard: (snapshot) => requirePart(snapshot, 'chatFrame'),
        chatToggle: (snapshot) => requirePart(snapshot, 'chatToggle'),
        entryWait: (snapshot) => requirePart(snapshot, 'chatEntry'),
        landscapeCards: (snapshot) => requirePart(snapshot, 'description')
    };

    // Not there is normal too: the page takes them away while its recommendations are open.
    function requireControls({ clientViewport, elements, fullscreen, playerParts }, names) {
        if (fullscreen.state === 'NONE') return result(CAPABILITY.UNSUPPORTED, 'fullscreen:NONE');
        const absent = names.find((name) => ABSENT.includes(elements[name]?.status));
        if (absent) return result(CAPABILITY.UNSUPPORTED, `${absent}:${elements[absent].status}`);
        return firstUnmeasured({
            fullscreen, clientViewport, player: elements.player, playerParts,
            ...Object.fromEntries(names.map((name) => [name, elements[name]]))
        }) ?? supported();
    }

    // Without a finger nothing of this is read, which its rules know about.
    function requireTouch({ clientViewport, elements, fullscreen, touchControls }) {
        if (touchControls?.status === 'MISSING') return result(CAPABILITY.UNSUPPORTED, 'touchControls:MISSING');
        const bar = touchControls?.isTouch ? { controlBar: elements.controlBar } : {};
        return firstUnmeasured({ touchControls, fullscreen, clientViewport, player: elements.player, ...bar }) ?? supported();
    }

    // Not there is normal: not every video has a chat, a long description or both.
    function requirePart({ clientViewport, scroll, column, parts }, name) {
        const part = parts?.[name];
        if (ABSENT.includes(part?.status)) return result(CAPABILITY.UNSUPPORTED, `${name}:${part.status}`);
        return firstUnmeasured({ [name]: part, clientViewport, scroll, column }) ?? supported();
    }

    function evaluateFeature(name, evaluate, snapshot) {
        try {
            if (snapshot.targetBinding === 'MISMATCH') return result(CAPABILITY.UNKNOWN, 'dom-target-mismatch');
            if (snapshot.watchRoot.status !== 'MEASURED') {
                return result(CAPABILITY.UNKNOWN, `watchRoot:${snapshot.watchRoot.status}`);
            }
            const blind = snapshot.unwatched?.find((part) => WATCHED[name]?.includes(part));
            return blind ? result(CAPABILITY.UNKNOWN, `unwatched:${blind}`) : evaluate(snapshot);
        } catch {
            // One broken evaluator must not take the other features down.
            return result(CAPABILITY.UNKNOWN, FAULTS.evaluation);
        }
    }

    function evaluateCapabilities(snapshot) {
        return Object.freeze(Object.fromEntries(Object.entries(EVALUATORS).map(
            ([name, evaluate]) => [name, Object.freeze(evaluateFeature(name, evaluate, snapshot))]
        )));
    }

    // Each feature follows either the normal page or fullscreen. Those of the controls for
    // a finger follow whichever of the two there is.
    function resolveApplicability({ page, watch, fullscreen }) {
        const either = [watch, fullscreen].find((state) => state === 'APPLICABLE') ??
            [watch, fullscreen].find((state) => state !== 'NOT_APPLICABLE') ?? 'NOT_APPLICABLE';
        return Object.freeze(Object.fromEntries(Object.keys(EVALUATORS).map((name) => [name,
            FULLSCREEN_FEATURES.includes(name) ? fullscreen : WATCH_FEATURES.includes(name) ? watch
                : [...TOUCH_FEATURES, ...STANDING_FEATURES, ...MENU_FEATURES].includes(name) ? either : page])));
    }

    // policy(snapshot) returns a reason to stay away, or null when it agrees.
    function askPolicy(policy, snapshot) {
        if (!policy) return result(ELIGIBILITY.NOT_IMPLEMENTED, 'policy-not-implemented');
        try {
            const reason = policy(snapshot);
            return reason ? result(ELIGIBILITY.BLOCKED, reason) : result(ELIGIBILITY.ELIGIBLE, 'policy-agreed');
        } catch {
            return result(ELIGIBILITY.BLOCKED, FAULTS.policy);
        }
    }

    // Preconditions every policy must pass. Anything other than a confirmed
    // target, geometry and situation blocks the feature.
    function evaluateEligibility({
        snapshot, capabilities, featureApplicability, viewportReason, policies = {}
    }) {
        const blockedBy = (name, { state, reason }) => {
            if (snapshot.targetBinding !== 'MATCH') return `target-binding:${snapshot.targetBinding}`;
            if (state !== CAPABILITY.SUPPORTED) return `capability:${reason}`;
            if (featureApplicability[name] === 'APPLICABLE') return null;
            if (FULLSCREEN_FEATURES.includes(name) || snapshot.fullscreen.state !== 'NONE') {
                return `applicability:fullscreen-${snapshot.fullscreen.state ?? 'UNKNOWN'}`;
            }
            return `applicability:${viewportReason}`;
        };
        return Object.freeze(Object.fromEntries(Object.entries(capabilities).map(([name, capability]) => {
            const reason = blockedBy(name, capability);
            return [name, Object.freeze(reason
                ? result(ELIGIBILITY.BLOCKED, reason)
                : askPolicy(policies[name], snapshot))];
        })));
    }

    // The features whose judgement is broken. Not applicable, not there and not measured
    // are answers, and none of these.
    const findFaults = ({ capabilities, eligibility }) => Object.keys(capabilities)
        .filter((name) => [capabilities[name], eligibility[name]].some(({ reason }) => Object.values(FAULTS).includes(reason)));

    const api = {
        CAPABILITY, ELIGIBILITY, FEATURES: Object.freeze(Object.keys(EVALUATORS)), findFaults,
        evaluateCapabilities, resolveApplicability, evaluateEligibility
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewFeatureCapability = api;
})(typeof window !== 'undefined' ? window : globalThis);
