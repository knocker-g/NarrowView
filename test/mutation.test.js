const test = require('node:test');
const assert = require('node:assert/strict');
const featureCapability = require('../src/feature-capability.js');
const { createLedger, isValidOperation } = require('../src/mutation-ledger.js');
const { createMutationController } = require('../src/mutation-controller.js');
const {
    FakeElement, watchRoot, chatFrame, createBrowser, createConnectedRuntime, allowWrites
} = require('./fixtures/fake-browser.js');

const HOME = 'https://www.youtube.com/';
const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const B = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';

// Stands in for the future policy. The real one never returns ELIGIBLE yet.
const testPolicy = {
    ...featureCapability,
    evaluateEligibility: (input) => Object.fromEntries(
        Object.entries(featureCapability.evaluateEligibility(input)).map(([name, decision]) =>
            [name, decision.state === 'NOT_IMPLEMENTED' ? { state: 'ELIGIBLE', reason: 'test' } : decision]))
};

const OPERATIONS = [
    { target: 'details', kind: 'attribute', name: 'data-ynv-details', value: 'active' },
    { target: 'details', kind: 'class', name: 'ynv-details', value: 'on' },
    { target: 'details', kind: 'property', name: '--ynv-width', value: '412px' }
];

function setup({ options = {}, runtime = {}, prepare, probe } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    const details = allowWrites(root.querySelector('ytd-watch-metadata'));
    const chat = allowWrites(root.querySelector('ytd-live-chat-frame'));
    prepare?.({ root, details, chat });
    const browser = createBrowser({ href: A, root, ...options });
    const { lifecycle, adapter } = createConnectedRuntime(browser, {
        narrowMaxWidthPx: 500, featureCapability: testPolicy, ...runtime
    });
    const events = [];
    const controller = createMutationController({
        lifecycle, adapter, createLedger,
        probe: (name, detail) => { events.push(detail); probe?.(name, detail); }
    });
    lifecycle.start();
    browser.runFrame();
    const snapshot = () => lifecycle.getCurrent().snapshot;
    const apply = (operations = OPERATIONS, feature = 'detailsLayout') =>
        controller.apply(feature, snapshot(), operations);
    return { root, details, chat, browser, lifecycle, controller, events, snapshot, apply };
}

test('only Narrow View names can be written', () => {
    for (const operation of [
        { kind: 'attribute', name: 'hidden', value: 'x' },
        { kind: 'attribute', name: 'data-other', value: 'x' },
        { kind: 'attribute', name: 'style', value: 'x' },
        { kind: 'class', name: 'style-scope', value: 'on' },
        { kind: 'property', name: 'height', value: '1px' },
        { kind: 'property', name: '--yt-spec', value: '1px' },
        { kind: 'property', name: '--ynv-x', value: '' },
        { kind: 'constructor', name: 'ynv-x', value: 'on' }
    ]) assert.equal(isValidOperation(operation), false, JSON.stringify(operation));
    const { details, apply } = setup();
    assert.equal(apply([...OPERATIONS, { ...OPERATIONS[0], name: 'hidden' }]).reason, 'invalid-operation');
    assert.equal(details.writes, 0, 'validation happens before any write');
});

test('apply then cleanup restores the element exactly', () => {
    for (const initial of [{}, { class: 'theirs', style: 'color: red;' }]) {
        const { details, controller, apply } = setup({
            prepare: ({ details: element }) => Object.assign(element.attributes, initial)
        });
        assert.equal(apply().state, 'APPLIED');
        assert.equal(details.attributes['data-ynv-details'], 'active');
        assert.ok(details.classList.contains('ynv-details'));
        assert.equal(details.style.getPropertyValue('--ynv-width'), '412px');
        assert.equal(controller.cleanup('detailsLayout').state, 'CLEANED');
        assert.deepEqual(details.attributes, initial);
        assert.equal(controller.appliedCount(), 0);
    }
});

test('repeating apply or cleanup writes nothing', () => {
    const { details, controller, apply } = setup();
    apply();
    const { writes } = details;
    assert.equal(apply().state, 'UNCHANGED');
    assert.equal(details.writes, writes);
    controller.cleanup('detailsLayout');
    const afterCleanup = details.writes;
    controller.cleanup('detailsLayout');
    assert.equal(details.writes, afterCleanup);
});

test('a changed desired state updates, adds and removes, and still restores', () => {
    const { details, controller, apply } = setup();
    apply();
    assert.equal(apply([{ ...OPERATIONS[2], value: '300px' }]).state, 'APPLIED');
    assert.equal(details.style.getPropertyValue('--ynv-width'), '300px');
    assert.equal(details.attributes['data-ynv-details'], undefined);
    controller.cleanup('detailsLayout');
    assert.equal(details.style.getPropertyValue('--ynv-width'), '');
});

test('features are cleaned up independently and cannot take over a value', () => {
    const { details, chat, controller, apply } = setup();
    const chatOperation = { target: 'nativeChat', kind: 'attribute', name: 'data-ynv-chat', value: 'active' };
    apply();
    assert.equal(apply([chatOperation], 'nativeChatGeometry').state, 'APPLIED');
    assert.equal(apply([OPERATIONS[0]], 'playerLayout').reason, 'owned-by-other-feature');
    controller.cleanup('detailsLayout');
    assert.equal(details.attributes['data-ynv-details'], undefined);
    assert.equal(chat.attributes['data-ynv-chat'], 'active');
});

test('values that existed before or changed later are preserved', () => {
    const { details, controller, apply } = setup({
        prepare: ({ details: element }) => { element.attributes['data-ynv-details'] = 'before'; }
    });
    apply();
    details.attributes.style = '--ynv-width: 999px; color: red;'; // someone else
    const { undo } = controller.cleanup('detailsLayout');
    assert.deepEqual(undo, { restored: 2, protected: 1, failed: 0 });
    assert.equal(details.attributes['data-ynv-details'], 'before');
    assert.equal(details.attributes.style, '--ynv-width: 999px; color: red;');
});

test('a conflict yields until the next target instead of fighting', () => {
    const { browser, root, details, apply } = setup();
    apply();
    details.attributes['data-ynv-details'] = 'theirs';
    assert.equal(apply().state, 'CONFLICT');
    assert.equal(details.attributes['data-ynv-details'], 'theirs');
    assert.equal(details.style.getPropertyValue('--ynv-width'), '');
    const { writes } = details;
    assert.equal(apply().reason, 'yielded-for-this-target');
    assert.equal(details.writes, writes);
    browser.navigate(B);
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    browser.runFrame();
    assert.equal(apply().state, 'APPLIED');
});

test('a partial failure rolls the whole feature back', () => {
    const { details, controller, apply } = setup();
    details.style.setProperty = () => { throw new Error('boom'); };
    const outcome = apply();
    assert.equal(outcome.state, 'FAILED');
    assert.equal(outcome.error.message, 'boom');
    assert.deepEqual(details.attributes, {});
    assert.equal(controller.appliedCount(), 0);
});

test('a write the page silently drops is a failure, not a success', () => {
    const { details, apply } = setup();
    details.style.setProperty = () => {};
    assert.equal(apply().state, 'FAILED');
    assert.deepEqual(details.attributes, {});
});

test('a failed undo is reported, does not stop the rest and can be retried', () => {
    const { details, controller, apply } = setup();
    apply();
    const { removeAttribute } = details;
    details.removeAttribute = (name) => {
        if (name === 'data-ynv-details') throw new Error('locked');
        removeAttribute(name);
    };
    const first = controller.cleanup('detailsLayout');
    assert.equal(first.state, 'CLEANUP_INCOMPLETE');
    assert.deepEqual(first.undo, { restored: 2, protected: 0, failed: 1 });
    details.removeAttribute = removeAttribute;
    assert.equal(controller.cleanup('detailsLayout').state, 'CLEANED');
    assert.deepEqual(details.attributes, {});
});

test('SPA navigation, leaving, wide, pagehide and destroy all clean up', () => {
    for (const lose of [
        ({ browser }) => browser.navigate(B),
        ({ browser }) => browser.navigate(HOME),
        ({ browser }) => browser.resizeTo(501),
        ({ browser }) => browser.window.emit('pagehide'),
        ({ lifecycle }) => lifecycle.destroy(),
        ({ controller }) => controller.destroy()
    ]) {
        const context = setup();
        context.apply();
        lose(context);
        assert.deepEqual(context.details.attributes, {}, String(lose));
        assert.equal(context.controller.appliedCount(), 0);
    }
});

test('losing the DOM binding or the measurement cleans up', () => {
    const lost = setup();
    lost.apply();
    lost.root.attributes['video-id'] = 'BBBBBBBBBBB';
    lost.browser.window.emit('resize');
    lost.browser.runFrame();
    assert.deepEqual(lost.details.attributes, {});

    const failed = setup();
    failed.apply();
    failed.root.querySelectorAll = () => { throw new Error('boom'); };
    failed.browser.window.emit('resize');
    assert.throws(() => failed.browser.runFrame(), /boom/);
    assert.deepEqual(failed.details.attributes, {});
});

test('node replacement cleans the old node and never writes to it again', () => {
    const { browser, root, chat, apply, snapshot, controller } = setup();
    const operation = [{ target: 'nativeChat', kind: 'attribute', name: 'data-ynv-chat', value: 'active' }];
    const old = snapshot();
    apply(operation, 'nativeChatGeometry');
    chat.detach();
    const next = allowWrites(root.append(chatFrame()));
    assert.equal(controller.apply('nativeChatGeometry', old, operation).reason, 'stale-snapshot');
    browser.mutate(root, { added: [next], removed: [chat] });
    browser.runFrame();
    assert.equal(chat.attributes['data-ynv-chat'], undefined);
    const { writes } = chat;
    assert.equal(apply(operation, 'nativeChatGeometry').state, 'APPLIED');
    assert.equal(next.attributes['data-ynv-chat'], 'active');
    assert.equal(chat.writes, writes);
});

test('a silently replaced target node is refused', () => {
    const { root, details, snapshot, controller } = setup();
    const current = snapshot();
    details.detach();
    const next = allowWrites(root.append(new FakeElement('ytd-watch-metadata')));
    assert.equal(controller.apply('detailsLayout', current, OPERATIONS).reason, 'stale-node:details');
    assert.equal(details.writes + next.writes, 0);
});

test('stale or forged snapshots never write', () => {
    const { browser, details, snapshot, controller } = setup();
    const old = snapshot();
    for (const candidate of [null, { ...old }]) {
        assert.equal(controller.apply('detailsLayout', candidate, OPERATIONS).reason, 'stale-snapshot');
    }
    browser.window.emit('resize');
    assert.equal(controller.apply('detailsLayout', old, OPERATIONS).reason, 'stale-snapshot');
    browser.navigate(B);
    browser.navigate(A);
    browser.runFrame();
    assert.equal(controller.apply('detailsLayout', old, OPERATIONS).reason, 'stale-snapshot');
    assert.equal(details.writes, 0);
});

test('undecided viewport, unknown binding and the real policy all block', () => {
    for (const [options, reason] of [
        [{ runtime: { narrowMaxWidthPx: null } }, 'applicability:UNKNOWN'],
        [{ runtime: { featureCapability } }, 'eligibility:NOT_IMPLEMENTED'],
        [{ prepare: ({ root }) => { root.attributes = {}; } }, 'target-binding:UNKNOWN'],
        [{ prepare: ({ details }) => { details.rect = null; } }, 'capability']
    ]) {
        const { details, apply } = setup(options);
        assert.deepEqual([apply().state, apply().reason], ['REJECTED', reason]);
        assert.equal(details.writes, 0);
    }
});

test('outcomes reach diagnostics as codes and counts only', () => {
    const { events, apply, controller } = setup();
    apply();
    controller.cleanup('detailsLayout');
    assert.deepEqual(events, [{ state: 'APPLIED', applied: 1 }, { state: 'CLEANED', applied: 0 }]);
});

const EXTERNAL = [
    ['attribute', (details) => details.setAttribute('data-ynv-details', 'external')],
    ['class', (details) => details.classList.remove('ynv-details')],
    ['property', (details) => details.style.setProperty('--ynv-width', 'external')]
];

test('a conflict found by cleanup still protects the value from the next apply', () => {
    for (const [kind, change] of EXTERNAL) {
        const { details, controller, apply } = setup();
        apply();
        change(details);
        assert.equal(controller.cleanup('detailsLayout').undo.protected, 1, kind);
        const after = { ...details.attributes };
        for (let i = 0; i < 2; i += 1) assert.equal(apply().state, 'CONFLICT', kind);
        assert.deepEqual(details.attributes, after, kind);
    }
});

test('a conflict survives every temporary loss of the same target', () => {
    const resize = (width) => ({ browser }) => {
        browser.resizeTo(width);
        browser.runFrame();
    };
    const losses = {
        remeasure: [resize(412)],
        wide: [resize(501), resize(412)],
        bfcache: [({ browser }) => browser.window.emit('pagehide'),
            ({ browser }) => { browser.window.emit('pageshow'); browser.runFrame(); }],
        leaveAndReturn: [({ browser }) => browser.navigate(HOME),
            ({ browser }) => { browser.navigate(A); browser.runFrame(); }],
        ineligible: [({ details }) => { details.rect = null; }, resize(412),
            ({ details, apply }) => { apply(); details.rect = [300, 0, 412, 180]; }, resize(412)],
        measurementFailure: [({ root, browser }) => {
            root.querySelectorAll = () => { throw new Error('boom'); };
            browser.window.emit('resize');
            assert.throws(() => browser.runFrame(), /boom/);
            delete root.querySelectorAll;
        }, resize(412)],
        cleanupAll: [({ controller }) => controller.cleanupAll()]
    };
    for (const [name, steps] of Object.entries(losses)) {
        const context = setup();
        context.apply();
        context.details.setAttribute('data-ynv-details', 'external');
        steps.forEach((step) => step(context));
        assert.equal(context.apply().state, 'CONFLICT', name);
        assert.equal(context.details.attributes['data-ynv-details'], 'external', name);
    }
});

test('a conflict does not block other features or the next target', () => {
    const { browser, root, details, controller, apply } = setup();
    const chatOperation = [{ target: 'nativeChat', kind: 'attribute', name: 'data-ynv-chat', value: 'active' }];
    apply();
    details.setAttribute('data-ynv-details', 'external');
    controller.cleanup('detailsLayout');
    assert.equal(apply(chatOperation, 'nativeChatGeometry').state, 'APPLIED');
    browser.navigate(B);
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    browser.runFrame();
    assert.equal(apply().state, 'APPLIED');
    controller.cleanup('detailsLayout');
    assert.equal(details.attributes['data-ynv-details'], 'external', 'restored to what was there');
});

test('a failed cleanup keeps both the pending entry and the conflict', () => {
    const { browser, root, details, controller, apply } = setup();
    apply();
    details.setAttribute('data-ynv-details', 'external');
    const { style } = details;
    const { removeProperty } = style;
    style.removeProperty = () => { throw new Error('locked'); };
    const first = controller.cleanup('detailsLayout');
    assert.deepEqual(first.undo, { restored: 1, protected: 1, failed: 1 });
    assert.equal(apply().state, 'CONFLICT');
    assert.equal(controller.appliedCount(), 1, 'the failed entry is still tracked');
    style.removeProperty = removeProperty;
    browser.navigate(B);
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    browser.runFrame();
    assert.equal(details.style.getPropertyValue('--ynv-width'), '', 'retried on release');
    assert.equal(apply().state, 'APPLIED', 'an old conflict does not follow to the next target');
});

const CHAT = [{ target: 'nativeChat', kind: 'attribute', name: 'data-ynv-chat', value: 'active' }];
const brokenProbe = () => { throw new Error('secret AAAAAAAAAAA'); };

function setupBoth(probe) {
    const context = setup({ probe });
    assert.equal(context.apply().state, 'APPLIED');
    assert.equal(context.apply(CHAT, 'nativeChatGeometry').state, 'APPLIED');
    assert.equal(context.controller.appliedCount(), 2);
    return context;
}

test('a failing report never stops the cleanup of any feature', () => {
    const losses = {
        lifecycleDestroy: ({ lifecycle }) => lifecycle.destroy(),
        controllerDestroy: ({ controller }) => controller.destroy(),
        cleanupAll: ({ controller }) => controller.cleanupAll(),
        navigation: ({ browser }) => browser.navigate(B),
        suspend: ({ browser }) => browser.window.emit('pagehide'),
        // The page is still measured, so only reconcile can notice this one.
        reconcile: ({ browser, details, chat }) => {
            details.rect = null;
            chat.rect = null;
            browser.window.emit('resize');
            browser.runFrame();
        }
    };
    for (const [name, lose] of Object.entries(losses)) {
        let broken = false;
        const context = setupBoth(() => { if (broken) brokenProbe(); });
        broken = true;
        lose(context);
        assert.deepEqual(context.details.attributes, {}, name);
        assert.equal(context.chat.attributes['data-ynv-chat'], undefined, name);
        assert.equal(context.controller.appliedCount(), 0, name);
        assert.equal(context.controller.reportFailureCount(), 2, name);
        const { result, release } = context.lifecycle.getStatus().failures;
        assert.deepEqual([result, release], [0, 0], `${name}: not a subscriber failure`);
    }
});

test('a failing report changes no mutation result', () => {
    const run = (probe) => {
        const context = setup({ probe });
        const { browser, details, chat, controller, apply, snapshot } = context;
        const log = [];
        const step = (name, outcome) => log.push([name, outcome && { ...outcome, error: outcome.error?.message },
            { ...details.attributes }, { ...chat.attributes }, details.writes, chat.writes, controller.appliedCount()]);
        const swap = (target, name, replacement, action) => {
            const original = target[name];
            target[name] = replacement;
            try { action(); } finally { target[name] = original; }
        };
        const fail = () => { throw new Error('locked'); };

        step('stale', controller.apply('detailsLayout', { ...snapshot() }, OPERATIONS));
        swap(details.style, 'setProperty', fail, () => step('failed write', apply()));
        step('applied', apply());
        step('unchanged', apply());
        step('other feature', apply(CHAT, 'nativeChatGeometry'));
        step('owned', apply([OPERATIONS[0]], 'playerLayout'));
        const { removeAttribute } = details;
        const failOne = (name) => (name === 'data-ynv-details' ? fail() : removeAttribute(name));
        swap(details, 'removeAttribute', failOne, () => step('failed undo', controller.cleanup('detailsLayout')));
        step('retried undo', controller.cleanup('detailsLayout'));
        step('applied again', apply());
        details.setAttribute('data-ynv-details', 'external');
        step('conflict', apply());
        step('yielded', apply());
        browser.navigate(B);
        step('released');
        return { log, events: context.events, failures: controller.reportFailureCount() };
    };
    const healthy = run();
    const failing = run(brokenProbe);
    assert.deepEqual(failing.log, healthy.log);
    assert.deepEqual(healthy.log.slice(0, -1).map(([, { state }]) => state), [
        'REJECTED', 'FAILED', 'APPLIED', 'UNCHANGED', 'APPLIED', 'REJECTED',
        'CLEANUP_INCOMPLETE', 'CLEANED', 'APPLIED', 'CONFLICT', 'CONFLICT'
    ]);
    // One attempt per outcome: a failed report is never reported again.
    assert.deepEqual(failing.events, healthy.events);
    assert.deepEqual([healthy.failures, failing.failures], [0, failing.events.length]);
});
