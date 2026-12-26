// Run with node test/fixtures/probe-fullscreen-playlist.js.
// Diagnostic experiment. A missed recovery is reported, never required to persist.
// automatic: corrected without help. afterProbe: after one more measurement from outside.
// -late: the page is ready only after the last check. interrupted-twice and
// style-rewritten end in a stop that another measurement does not lift.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createFullscreenPage, DEVICE } = require('./fullscreen-page.js');
const { FakeElement } = require('./fake-browser.js');
const url = id => 'https://www.youtube.com/watch?v=' + id.repeat(11) + '&list=PLexample';

function start() {
    const page = createFullscreenPage();
    page.lifecycle.destroy(); // replace the fixture's single correction with the manifest entry point
    page.root.append(new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist' }));
    const context = vm.createContext({ window: page.window, URL, console, structuredClone });
    for (const filename of require('../../manifest.json').content_scripts[0].js) {
        vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../..', filename), 'utf8'), context, { filename });
    }
    page.browser.navigate(url('A'));
    page.enter();
    page.wait();
    assert.deepEqual(page.box(), DEVICE.candidate);
    return page;
}

function updateId(page, id) {
    page.root.attributes['video-id'] = id.repeat(11);
    for (const observer of page.browser.observers.mutation) {
        if (observer.targets.get(page.root)?.attributeFilter?.includes('video-id')) {
            observer.callback([{ type: 'attributes', target: page.root, attributeName: 'video-id' }]);
        }
    }
}

function step(p) {
    p.settle();
    p.browser.runTimers();
    p.settle();
}

function runStopped(mode) {
    const p = start();
    p.browser.navigate(url('B'));
    updateId(p, 'B');
    step(p);
    if (mode === 'style-rewritten') p.video.attributes.style = 'width: 732px;';
    for (let count = 0; mode === 'interrupted-twice' && count < 2; count += 1) {
        p.place(p.player, [0, 36, 923.4, 411.4]);
        p.settle();
        p.openChat();
        step(p);
    }
    p.window.emit('resize');
    p.wait();
    const automatic = p.isApplied();
    p.window.YouTubeNarrowViewRuntime.requestMeasure('probe');
    p.wait();
    return { mode, gate: 'policy-agreed', owner: 'CHAT', automatic, afterProbe: p.isApplied() };
}

function run(name) {
    const isLate = name.endsWith('-late');
    const mode = name.replace(/-late$/, '');
    const p = start();
    const runtime = p.window.YouTubeNarrowViewRuntime;
    p.browser.navigate(url('B'));
    assert.equal(p.isApplied(), false, 'old correction released');
    if (mode === 'late-id') p.wait();
    if (mode !== 'wrong-id') updateId(p, 'B');
    if (mode === 'transient-cover' || mode === 'persistent-cover') p.document.topmost = p.player;
    if (mode === 'position-only' || mode === 'transition-end') p.place(p.chat, [626, 60, 402, 596]);
    if (mode === 'width') p.place(p.player, [0, 36, 923, 411]);
    if (mode === 'chat-reopens' || mode === 'chat-closed') p.closeChat();
    if (isLate || mode === 'chat-closed') p.wait();
    else step(p);
    const first = runtime.getCurrent();
    const gate = first.eligibility.fullscreenVideo.reason;
    const owner = first.snapshot.stage.topmost.owner;
    const blocked = ['wrong-id', 'persistent-cover', 'chat-closed'].includes(mode);
    if (!blocked) p.arrange();
    if (mode === 'transition-end') p.browser.emitDocument('transitionend', p.chat);
    p.wait();
    const automatic = p.isApplied();
    if (automatic) assert.deepEqual(p.box(), DEVICE.candidate);
    runtime.requestMeasure('probe');
    p.wait();
    assert.equal(p.isApplied(), !blocked, mode);
    if (blocked) assert.equal(automatic, false);
    if (!blocked) assert.deepEqual(p.box(), DEVICE.candidate);
    const afterProbe = p.isApplied();
    assert.equal(p.document.fullscreenElement, p.document);
    assert.ok(Object.values(runtime.getStatus().failures).every(n => n === 0));
    p.arrange();
    for (const id of ['C', 'B', 'A']) {
        p.browser.navigate(url(id));
        updateId(p, id);
        p.wait();
        assert.deepEqual(p.box(), DEVICE.candidate);
    }
    p.exit();
    p.wait();
    assert.equal(p.isApplied(), false);
    runtime.destroy();
    return { mode: name, gate, owner, automatic, afterProbe };
}

console.table(['sync', 'late-id', 'width', 'chat-reopens', 'transition-end', 'position-only',
    'position-only-late', 'transient-cover', 'transient-cover-late', 'wrong-id', 'persistent-cover', 'chat-closed'].map(run)
    .concat(['interrupted-twice', 'style-rewritten'].map(runStopped)));
