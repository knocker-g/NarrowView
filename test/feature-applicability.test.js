// Which features may work where: the normal page and fullscreen are separate.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
    classifyPage, evaluateApplicability, evaluateFullscreenApplicability
} = require('../src/page-target.js');
const { watchRoot, createBrowser, createConnectedRuntime } = require('./fixtures/fake-browser.js');

const A = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const HOME = 'https://www.youtube.com/';

function setup({ href = A, ...options } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href, root });
    const { lifecycle, adapter } = createConnectedRuntime(browser, options);
    lifecycle.start();
    browser.runFrame();
    return { browser, root, lifecycle, adapter, current: () => lifecycle.getCurrent() };
}

test('page and fullscreen applicability are decided separately', () => {
    const [watch, home, unknown] = [A, HOME, 'https://www.youtube.com/live/x'].map(classifyPage);
    for (const [page, viewport, fullscreen, expected] of [
        [watch, 'NARROW', 'NONE', ['APPLICABLE', 'NOT_APPLICABLE']],
        [watch, 'UNKNOWN', 'NONE', ['UNKNOWN', 'NOT_APPLICABLE']],
        [watch, 'UNKNOWN', 'DOCUMENT', ['NOT_APPLICABLE', 'APPLICABLE']],
        [watch, 'WIDE', 'DOCUMENT', ['NOT_APPLICABLE', 'APPLICABLE']],
        [watch, 'NARROW', 'ELEMENT', ['NOT_APPLICABLE', 'NOT_APPLICABLE']],
        [watch, 'NARROW', 'UNKNOWN', ['UNKNOWN', 'UNKNOWN']],
        [home, 'NARROW', 'DOCUMENT', ['NOT_APPLICABLE', 'NOT_APPLICABLE']],
        [unknown, 'NARROW', 'DOCUMENT', ['NOT_APPLICABLE', 'UNKNOWN']]
    ]) {
        assert.deepEqual([
            evaluateApplicability(page, viewport, fullscreen), evaluateFullscreenApplicability(page, fullscreen)
        ], expected, `${page.state} ${viewport} ${fullscreen}`);
    }
});

test('device: the document width decides, not an innerWidth enlarged by overflow', () => {
    // 411 / 435 is the portrait measurement: 24px of content leave the page.
    const { browser, lifecycle, current } = setup({ narrowMaxWidthPx: 420 });
    browser.resizeTo(411, 435);
    browser.runFrame();
    assert.equal(lifecycle.getStatus().viewportClass, 'NARROW');
    assert.equal(current().snapshot.clientViewport.width, 411);
    assert.equal(current().snapshot.layoutViewport.width, 435);
    browser.resizeTo(857, 857);
    assert.equal(lifecycle.getStatus().viewportClass, 'WIDE');
    browser.resizeTo(0, 411);
    assert.deepEqual([lifecycle.getStatus().viewportClass, lifecycle.getStatus().viewportReason],
        ['UNKNOWN', 'viewport-unreadable'], 'there is no fallback to innerWidth');
});

test('a wide page is observed in fullscreen only, and its page features stay off', () => {
    const { browser, lifecycle, current } = setup({ narrowMaxWidthPx: 420 });
    browser.resizeTo(857);
    assert.equal(lifecycle.getStatus().observing, false);
    assert.equal(browser.frames.size, 0);
    browser.setFullscreen(browser.document);
    browser.runFrame();
    assert.deepEqual(current().featureApplicability, {
        watchOverflow: 'NOT_APPLICABLE', playerLayout: 'NOT_APPLICABLE', detailsLayout: 'NOT_APPLICABLE',
        nativeChatGeometry: 'NOT_APPLICABLE', playlistLayout: 'NOT_APPLICABLE', fullscreenVideo: 'APPLICABLE',
        fullscreenChat: 'APPLICABLE', fullscreenPlaylist: 'APPLICABLE', fullscreenPanel: 'APPLICABLE', fullscreenControls: 'APPLICABLE', fullscreenGrid: 'APPLICABLE',
        theatreVideo: 'NOT_APPLICABLE', pageOrder: 'NOT_APPLICABLE', watchColumn: 'NOT_APPLICABLE',
        chatFit: 'NOT_APPLICABLE', titleText: 'NOT_APPLICABLE', channelRow: 'NOT_APPLICABLE', detailsCard: 'NOT_APPLICABLE',
        descriptionToggle: 'NOT_APPLICABLE', chatCard: 'NOT_APPLICABLE', chatToggle: 'NOT_APPLICABLE', entryWait: 'NOT_APPLICABLE',
        landscapeCards: 'NOT_APPLICABLE',
        // On the page as well, wherever there is a player.
        touchControls: 'APPLICABLE', openControls: 'APPLICABLE', buttonHints: 'APPLICABLE', theatreButton: 'APPLICABLE', expandButton: 'APPLICABLE', controlPlaces: 'APPLICABLE', seekPreview: 'APPLICABLE',
        panelButtons: 'APPLICABLE', seekAcross: 'APPLICABLE', swipeExit: 'APPLICABLE', theatreChat: 'APPLICABLE', panelBelow: 'APPLICABLE', dragRest: 'APPLICABLE',
        menuLook: 'APPLICABLE', menuOrder: 'APPLICABLE', menuColumns: 'APPLICABLE', menuSheet: 'APPLICABLE', menuCentre: 'APPLICABLE', menuOutside: 'APPLICABLE', menuClose: 'APPLICABLE', volumeSlider: 'APPLICABLE'
    });
    assert.equal(current().eligibility.detailsLayout.reason, 'applicability:fullscreen-DOCUMENT');
    browser.setFullscreen(null);
    assert.equal(lifecycle.getStatus().observing, false);
    assert.deepEqual([browser.frames.size, browser.observers.mutation.size, browser.observers.resize.size], [0, 0, 0]);
});

test('without a policy nothing becomes eligible, in fullscreen either', () => {
    const { browser, current } = setup();
    browser.setFullscreen(browser.document);
    browser.runFrame();
    assert.equal(current().capabilities.fullscreenVideo.state, 'SUPPORTED');
    assert.equal(current().eligibility.fullscreenVideo.state, 'NOT_IMPLEMENTED');
    assert.ok(Object.values(current().eligibility).every(({ state }) => state !== 'ELIGIBLE'));
});

test('a policy is asked only after the preconditions, and a broken one blocks', () => {
    const asked = [];
    let answer = () => null;
    const { browser, root, current } = setup({
        policies: { fullscreenVideo: (snapshot) => { asked.push(snapshot); return answer(); } }
    });
    assert.equal(asked.length, 0, 'not in fullscreen');
    const decide = () => { browser.window.emit('resize'); browser.runFrame(); return current().eligibility.fullscreenVideo; };
    browser.setFullscreen(browser.document);
    assert.equal(decide().state, 'ELIGIBLE');
    answer = () => 'some-reason';
    assert.deepEqual(decide(), { state: 'BLOCKED', reason: 'some-reason' });
    answer = () => { throw new Error('AAAAAAAAAAA'); };
    assert.deepEqual(decide(), { state: 'BLOCKED', reason: 'policy-error' });
    const count = asked.length;
    root.attributes['video-id'] = 'BBBBBBBBBBB';
    assert.equal(decide().reason, 'target-binding:MISMATCH');
    assert.equal(asked.length, count);
});

test('the extra readings are taken in fullscreen only', () => {
    const { browser, root, adapter, current } = setup();
    assert.deepEqual([current().snapshot.fullscreen.state, current().snapshot.stage], ['NONE', null]);
    const chat = root.querySelector('ytd-live-chat-frame');
    const watchesChat = () => adapter.getMutationTargets().some(({ target }) => target === chat);
    assert.equal(watchesChat(), false);
    Object.assign(root.querySelector('video'), { videoWidth: 854, videoHeight: 480 });
    browser.setFullscreen(browser.document);
    browser.runFrame();
    const { fullscreen, stage } = current().snapshot;
    assert.deepEqual([fullscreen.state, fullscreen.containsVideo, fullscreen.containsChat], ['DOCUMENT', true, true]);
    assert.deepEqual([stage.video.intrinsicWidth, stage.chatIframe.status, stage.chatVisible.value], [854, 'MEASURED', true]);
    assert.equal(watchesChat(), true);
});

test('UI of this extension never counts as covering the picture', () => {
    const root = watchRoot('AAAAAAAAAAA');
    const browser = createBrowser({ href: A, root });
    const { document } = browser;
    const own = document.append(root.querySelector('ytd-watch-metadata')); // any element will do
    const iframe = root.querySelector('iframe');
    document.elementsFromPoint = () => [own, iframe];
    document.fullscreenElement = document;
    root.querySelector('video').place([420, 0, 412, 232]);
    const read = (isOwnOverlay) => require('../src/youtube-adapter.js')
        .createAdapter({ window: browser.window, document, isOwnOverlay }).read().stage.topmost.owner;
    assert.equal(read(), 'OTHER');
    assert.equal(read((element) => element === own), 'CHAT');
});
