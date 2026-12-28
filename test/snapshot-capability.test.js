const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateCapabilities, FEATURES } = require('../src/feature-capability.js');
const { FakeElement, watchRoot, chatFrame, createBrowser, createRuntime } = require('./fixtures/fake-browser.js');

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';

function measured({ href = A, rootOptions, root = watchRoot('AAAAAAAAAAA', rootOptions), prepare, ...options } = {}) {
    const browser = createBrowser({ href, root, ...options });
    prepare?.(browser, root);
    const runtime = createRuntime(browser);
    runtime.start();
    browser.runFrame();
    return { browser, runtime, root, ...runtime.getCurrent() };
}

const states = (capabilities) =>
    Object.fromEntries(Object.entries(capabilities).map(([name, { state }]) => [name, state]));

test('snapshot carries identity, viewports, scroll, elements and overflow', () => {
    const { snapshot } = measured({ prepare: ({ window }) => { window.scrollY = 120; } });
    assert.equal(snapshot.identity.targetKey, 'watch:AAAAAAAAAAA|list:');
    assert.match(snapshot.identity.frameKey, /^node:\d+\/iframe:\d+$/);
    assert.equal(snapshot.targetBinding, 'MATCH');
    assert.deepEqual(snapshot.layoutViewport, { status: 'MEASURED', width: 412, height: 900 });
    assert.deepEqual(snapshot.visualViewport,
        { status: 'MEASURED', width: 412, height: 900, offsetTop: 0, offsetLeft: 0, scale: 1 });
    assert.deepEqual(snapshot.scroll, { status: 'MEASURED', x: 0, y: 120 });
    assert.deepEqual(snapshot.elements.nativeChat.rect, { top: 420, left: 0, width: 412, height: 500 });
    assert.equal(snapshot.overflow.document.overflowX, 980 - 412);
    assert.equal(snapshot.overflow.details.overflowX, 88);
    assert.ok(Object.isFrozen(snapshot.elements.player.rect));
});

test('zero, not rendered, missing and invalid geometry stay distinguishable', () => {
    const read = (rect) => measured({
        prepare: (_, root) => { root.querySelector('ytd-watch-metadata').rect = rect; }
    });
    const zero = read([300, 0, 412, 0]);
    assert.equal(zero.snapshot.elements.details.status, 'MEASURED');
    assert.equal(zero.snapshot.elements.details.rect.height, 0);
    assert.equal(zero.capabilities.detailsLayout.state, 'SUPPORTED');
    const cases = [
        [read(null), 'NOT_RENDERED'],
        [read([Number.NaN, 0, 412, 10]), 'INVALID'],
        [read([0, 0, -1, 10]), 'INVALID'],
        [measured({ rootOptions: { omit: ['ytd-watch-metadata'] } }), 'MISSING']
    ];
    for (const [{ snapshot, capabilities }, status] of cases) {
        assert.equal(snapshot.elements.details.status, status);
        assert.equal(snapshot.elements.details.rect, null);
        assert.equal(capabilities.detailsLayout.state, 'UNKNOWN');
        assert.equal(capabilities.playerLayout.state, 'SUPPORTED');
    }
});

test('VisualViewport may be unavailable but not invalid for chat geometry', () => {
    const absent = measured({ visualViewport: false });
    assert.deepEqual(absent.snapshot.visualViewport, { status: 'UNAVAILABLE' });
    assert.equal(absent.capabilities.nativeChatGeometry.state, 'SUPPORTED');
    const invalid = measured({ prepare: ({ window }) => { window.visualViewport.height = Number.NaN; } });
    assert.equal(invalid.capabilities.nativeChatGeometry.state, 'UNKNOWN');
    assert.equal(invalid.capabilities.detailsLayout.state, 'SUPPORTED');
});

test('chat absence is UNSUPPORTED for chat only', () => {
    const { snapshot, capabilities } = measured({ rootOptions: { chat: false } });
    assert.equal(snapshot.identity.frameKey, 'MISSING');
    assert.deepEqual(states(capabilities), {
        watchOverflow: 'SUPPORTED',
        playerLayout: 'SUPPORTED',
        detailsLayout: 'SUPPORTED',
        nativeChatGeometry: 'UNSUPPORTED',
        playlistLayout: 'UNSUPPORTED',
        fullscreenChat: 'UNSUPPORTED', fullscreenPlaylist: 'UNSUPPORTED', fullscreenPanel: 'UNSUPPORTED', fullscreenVideo: 'UNSUPPORTED', fullscreenControls: 'UNSUPPORTED', fullscreenGrid: 'UNSUPPORTED',
        touchControls: 'UNKNOWN', openControls: 'UNKNOWN', buttonHints: 'UNKNOWN', theatreButton: 'UNKNOWN', expandButton: 'UNKNOWN', // not asked for
        menuLook: 'UNKNOWN', menuOrder: 'UNKNOWN', menuColumns: 'UNKNOWN', menuSheet: 'UNKNOWN', menuCentre: 'UNKNOWN', menuOutside: 'UNKNOWN', menuClose: 'UNKNOWN', volumeSlider: 'UNKNOWN',
        controlPlaces: 'UNKNOWN', seekPreview: 'UNKNOWN', panelButtons: 'UNSUPPORTED', seekAcross: 'UNSUPPORTED', swipeExit: 'UNSUPPORTED',
        theatreChat: 'UNKNOWN', panelBelow: 'UNKNOWN', dragRest: 'UNKNOWN', theatreVideo: 'UNKNOWN', pageOrder: 'UNKNOWN',
        watchColumn: 'UNKNOWN', // the product does not read the column
        chatFit: 'UNSUPPORTED',
        // Neither does it read the parts of the details.
        titleText: 'UNKNOWN', channelRow: 'UNKNOWN', detailsCard: 'UNKNOWN', descriptionToggle: 'UNKNOWN', chatCard: 'UNKNOWN', chatToggle: 'UNKNOWN', entryWait: 'UNKNOWN',
        landscapeCards: 'UNKNOWN'
    });
});

test('playlist capability depends on both the URL and the DOM', () => {
    const state = (href, playlist) =>
        measured({ href, rootOptions: { playlist } }).capabilities.playlistLayout.state;
    assert.equal(state(A, false), 'UNSUPPORTED');
    assert.equal(state(`${A}&list=PL1`, true), 'SUPPORTED');
    assert.equal(state(`${A}&list=PL1`, false), 'UNKNOWN');
});

test('a throwing read is reported and isolated to its feature', () => {
    const { snapshot, capabilities } = measured({
        prepare: (_, root) => {
            root.querySelector('ytd-watch-metadata').getBoundingClientRect = () => { throw new Error('boom'); };
        }
    });
    assert.equal(snapshot.elements.details.status, 'ERROR');
    assert.equal(snapshot.elements.details.error, 'boom');
    assert.equal(capabilities.detailsLayout.state, 'UNKNOWN');
    assert.equal(capabilities.nativeChatGeometry.state, 'SUPPORTED');
});

test('a throwing root read keeps its message and yields only UNKNOWN', () => {
    const { snapshot, capabilities } = measured({
        prepare: (_, root) => { root.getClientRects = () => { throw new Error('root boom'); }; }
    });
    assert.equal(snapshot.watchRoot.error, 'root boom');
    assert.ok(Object.values(capabilities).every(({ state }) => state === 'UNKNOWN'));
});

test('a throwing evaluator does not affect the others', () => {
    const { snapshot } = measured();
    const elements = { ...snapshot.elements };
    Object.defineProperty(elements, 'nativeChat', { get() { throw new Error('broken'); } });
    const capabilities = evaluateCapabilities({ ...snapshot, elements });
    assert.deepEqual(Object.keys(capabilities), [...FEATURES]);
    assert.equal(capabilities.nativeChatGeometry.reason, 'evaluation-error', 'a fixed code, not the message');
    assert.equal(capabilities.nativeChatGeometry.state, 'UNKNOWN');
    assert.equal(capabilities.playerLayout.state, 'SUPPORTED');
});

test('ambiguous elements are not guessed', () => {
    const { snapshot, capabilities } = measured({
        prepare: (_, root) => root.append(new FakeElement('ytd-watch-metadata'))
    });
    assert.equal(snapshot.elements.details.status, 'AMBIGUOUS');
    assert.equal(capabilities.detailsLayout.state, 'UNKNOWN');
});

test('DOM still showing another video makes every feature UNKNOWN', () => {
    const { snapshot, capabilities } = measured({ root: watchRoot('BBBBBBBBBBB') });
    assert.equal(snapshot.targetBinding, 'MISMATCH');
    assert.ok(Object.values(capabilities).every(({ state }) => state === 'UNKNOWN'));
});

test('an absent DOM video id is reported as an unknown binding', () => {
    const { snapshot } = measured({ prepare: (_, root) => { root.attributes = {}; } });
    assert.equal(snapshot.targetBinding, 'UNKNOWN');
});

test('chat frame and inner iframe replacement both reject the old snapshot', () => {
    for (const replace of [
        (root) => {
            const old = root.querySelector('ytd-live-chat-frame');
            old.detach();
            return { parent: root, added: [root.append(chatFrame())], removed: [old] };
        },
        (root) => {
            const chat = root.querySelector('ytd-live-chat-frame');
            const old = chat.querySelector('iframe');
            old.detach();
            const added = [chat.append(new FakeElement('iframe', { id: 'chatframe' }))];
            return { parent: chat, added, removed: [old] };
        }
    ]) {
        const { browser, runtime, root, snapshot } = measured();
        const change = replace(root);
        assert.equal(runtime.findStaleField(snapshot), 'frameKey', 'before any observer callback');
        assert.equal(runtime.getCurrent(), null);
        browser.mutate(change.parent, change);
        browser.runFrame();
        assert.notEqual(runtime.getCurrent().snapshot.identity.frameKey, snapshot.identity.frameKey);
    }
});

test('watch root replacement is detected and observed again', () => {
    const { browser, runtime, root, snapshot } = measured();
    root.detach();
    const next = browser.manager.append(watchRoot('AAAAAAAAAAA'));
    assert.equal(runtime.findStaleField(snapshot), 'rootKey');
    browser.mutate(browser.manager, { added: [next], removed: [root] });
    browser.runFrame();
    assert.notEqual(runtime.getCurrent(), null);
    const observed = [...browser.observers.mutation].flatMap((observer) => [...observer.targets.keys()]);
    assert.ok(observed.includes(next));
    assert.ok(!observed.includes(root));
});

test('a DOM video id change rejects the old snapshot before any observer callback', () => {
    for (const change of [
        (root) => { root.attributes['video-id'] = 'BBBBBBBBBBB'; },
        (root) => { root.attributes = {}; }
    ]) {
        const { browser, runtime, root, snapshot } = measured();
        root.getBoundingClientRect = () => { throw new Error('staleness checks must not re-measure'); };
        change(root);
        assert.equal(runtime.findStaleField(snapshot), 'domVideoKey');
        assert.equal(runtime.getCurrent(), null);
        assert.equal(browser.frames.size, 0, 'the check itself schedules nothing');
    }
});

test('restoring or rewriting the same DOM video id keeps the snapshot current', () => {
    const { runtime, root, snapshot } = measured();
    root.attributes['video-id'] = 'AAAAAAAAAAA';
    assert.equal(runtime.findStaleField(snapshot), null);
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    assert.equal(runtime.getCurrent(), null);
    root.attributes['video-id'] = 'AAAAAAAAAAA';
    assert.equal(runtime.findStaleField(snapshot), null);
    assert.notEqual(runtime.getCurrent(), null);
});

test('re-measuring after DOM video id changes recovers, and only MATCH is not blocked by binding', () => {
    const { browser, runtime, root } = measured();
    const remeasure = (attributes) => {
        root.attributes = attributes;
        [...browser.observers.mutation]
            .filter((observer) => [...observer.targets.values()].some((options) => options.attributes))
            .forEach((observer) => observer.callback([{ type: 'attributes' }]));
        assert.equal(runtime.getCurrent(), null);
        browser.runFrame();
        return runtime.getCurrent();
    };
    const mismatch = remeasure({ 'video-id': 'BBBBBBBBBBB' });
    assert.equal(mismatch.snapshot.targetBinding, 'MISMATCH');
    assert.equal(mismatch.eligibility.playerLayout.reason, 'target-binding:MISMATCH');
    const unknown = remeasure({});
    assert.equal(unknown.snapshot.targetBinding, 'UNKNOWN');
    assert.equal(unknown.capabilities.playerLayout.state, 'SUPPORTED', 'still observable');
    assert.deepEqual(unknown.eligibility.playerLayout, { state: 'BLOCKED', reason: 'target-binding:UNKNOWN' });
    const match = remeasure({ 'video-id': 'AAAAAAAAAAA' });
    assert.equal(match.snapshot.targetBinding, 'MATCH');
    assert.equal(match.eligibility.playerLayout.reason, 'applicability:threshold-undecided');
});
