// How the corrections are connected, and what the entry of the product passes on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ADAPTER_OPTIONS, POLICIES, connectCorrections } = require('../src/corrections.js');
const { createColumnPage } = require('./fixtures/column-page.js');

const source = path.join(__dirname, '../src');

test('every policy there is is decided on, and all that they need is read', () => {
    const features = fs.readdirSync(source).filter((name) => /(-policy|entry-wait|swipe-exit|seek-preview)\.js$/.test(name)).flatMap((name) => {
        const policy = require(path.join(source, name));
        return (policy.POLICIES ?? [policy]).map(({ FEATURE, findBlock }) => [FEATURE, findBlock]);
    });
    assert.ok(features.length >= 11);
    assert.deepEqual(Object.keys(POLICIES).sort(), features.map(([name]) => name).sort());
    for (const [name, findBlock] of features) assert.equal(POLICIES[name], findBlock, name);
    assert.deepEqual(ADAPTER_OPTIONS, { readsColumn: true, readsChat: true, readsDetails: true, readsFullscreen: true, readsTouch: true, readsTheatre: true });
});

test('a tap is listened to without a way to hold it up, and told as one word', () => {
    const page = createColumnPage({ connect: false });
    const { window, document, lifecycle, adapter } = page;
    const taps = ['pointerdown', 'pointercancel', 'click'];
    const added = new Map();
    const original = document.addEventListener;
    document.addEventListener = (type, listener, options) => {
        if (taps.includes(type)) added.set(type, { listener, options });
        original.call(document, type, listener, options);
    };
    const told = [];
    const connected = connectCorrections({
        window, lifecycle, adapter: { ...adapter, describeTap: () => ({ on: 'TOGGLE' }) },
        report: { onTap: (type, event, hit) => told.push([type, hit.on]) }
    });
    document.addEventListener = original;
    assert.deepEqual(Object.keys(connected).sort(), ['acrossFit', 'belowFit', 'chatFit', 'columnFit', 'controller', 'controlsFit', 'dragRest', 'entryWait', 'fullscreenChatFit', 'gridFit', 'infoFit', 'menuCentre', 'menuClose', 'menuColumns', 'menuLook', 'menuOrder', 'menuOutside', 'menuSheet', 'orderFit', 'panelFit', 'placesFit', 'playlistFit', 'seekPreview', 'swipeExit', 'theatreFit', 'theatreVideoFit', 'touchFit', 'videoFit', 'volumeSlider']);
    assert.deepEqual([...added.keys()], taps);
    // Frozen: writing to the event, or stopping it, would throw.
    const event = Object.freeze({ pointerId: 1, pointerType: 'touch' });
    for (const { listener, options } of added.values()) {
        assert.deepEqual(options, { capture: true, passive: true });
        listener(event);
    }
    assert.deepEqual(told, taps.map((type) => [type, 'TOGGLE']));
});

test('a report of a tap that fails is counted as a report, not as a feature', () => {
    const { window, document, lifecycle, adapter, browser } = createColumnPage({ connect: false });
    connectCorrections({ window, lifecycle, adapter, report: { onTap() { throw new Error('report'); } } });
    browser.emitDocument('click', document);
    const { failures, features } = lifecycle.getStatus();
    assert.deepEqual([failures.report, failures.callback, features.entryWait.state], [1, 0, 'CONNECTED']);
});

test('the entry of the product hands everything to the runtime and starts it last', () => {
    const steps = [];
    let isFollowing = false;
    let signalOptions = null;
    const document = {};
    const adapter = {};
    const signals = [];
    const lifecycle = { start: () => steps.push('start') };
    const window = {
        document,
        YouTubeNarrowViewPageTarget: {}, YouTubeNarrowViewLayoutSnapshot: {}, YouTubeNarrowViewFeatureCapability: {},
        YouTubeNarrowViewMutationLedger: {}, YouTubeNarrowViewMutationController: {},
        YouTubeNarrowViewAdapter: {
            createAdapter: ({ window: page, document: own, ...options }) => {
                assert.deepEqual([page === window, own === document, { ...options }], [true, true, { ...ADAPTER_OPTIONS }]);
                return adapter;
            }
        },
        YouTubeNarrowViewPageSignals: { createSignals: (options) => { signalOptions = options; return signals; } },
        YouTubeNarrowViewLifecycle: {
            createLifecycle(options) {
                assert.equal(options.policies, POLICIES);
                assert.equal(options.signals, signals);
                assert.equal(options.adapter, adapter);
                assert.equal(options.probe, undefined);
                // May be asked before the corrections are connected.
                assert.equal(signalOptions.needsScroll(), false);
                return lifecycle;
            }
        },
        YouTubeNarrowViewCorrections: {
            ADAPTER_OPTIONS, POLICIES,
            connectCorrections(options) {
                assert.deepEqual(Object.keys(options).sort(), ['adapter', 'lifecycle', 'window']);
                steps.push('connect');
                return { chatFit: { isFollowing: () => isFollowing } };
            }
        }
    };
    const code = fs.readFileSync(path.join(source, 'content.js'), 'utf8');
    vm.runInNewContext(code, { window });
    vm.runInNewContext(code, { window });
    assert.deepEqual(steps, ['connect', 'start'], 'once');
    assert.deepEqual([signalOptions.document === document, signalOptions.adapter === adapter], [true, true]);
    assert.equal(signalOptions.needsScroll(), false);
    isFollowing = true;
    assert.equal(signalOptions.needsScroll(), true);
});
