// Theatre mode with an open chat, held upright, with the places that were measured on a
// real device: the page itself keeps 402 px beside the player for the chat, whatever the
// width of the screen is, so 9 px are left for the video. No correction is made for this
// layout. That all of them stay away from it, and that this costs none of them a video,
// is what is held here until there is one. The page's own rules were tried in Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { FakeElement, watchRoot, createBrowser } = require('./fixtures/fake-browser.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replaceAll('\r\n', '\n');
const { js } = JSON.parse(read('trial/manifest.json')).content_scripts[1];

function createTheatrePage({ hasPlaylist }) {
    const root = watchRoot('AAAAAAAAAAA');
    Object.assign(root.attributes, { theater: '', 'fixed-panels': '', 'is-single-column': '', squeezeback: '' });
    const [player, video, chat, iframe] = ['#movie_player', 'video', 'ytd-live-chat-frame', 'iframe'].map((selector) => root.querySelector(selector));
    player.place([56, 0, 9, 240]);
    video.place([173, 0, 9, 5]);
    chat.place([56, 9, 402, 398]);
    iframe.place([56, 9, 402, 398]);
    chat.computed = { position: 'fixed' };
    if (hasPlaylist) root.append(new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist', rect: [320, 5, 0, 70] }));
    const hrefOf = (letter) => `https://www.youtube.com/watch?v=${letter.repeat(11)}${hasPlaylist ? '&list=PLsecret' : ''}`;
    const browser = createBrowser({ href: hrefOf('A'), root, width: 411, height: 454 });
    const { window } = browser;
    Object.assign(browser.document.documentElement, { scrollWidth: 411 });
    let clock = 0;
    let controls = null;
    window.performance = { now: () => (clock += 1) };
    window.YouTubeNarrowViewDiagnosticPanel = { connect(_, given) { controls = given; }, setBoot() {}, refresh() {} };
    const context = vm.createContext({ window, URL, structuredClone });
    js.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    const settle = () => {
        for (let round = 0; round < 4; round += 1) {
            browser.runFrame();
            browser.runTimers();
        }
    };
    settle();
    return {
        root, settle, status: () => window.YouTubeNarrowViewRuntime.getStatus(),
        go(letter) {
            browser.navigate(hrefOf(letter));
            root.attributes['video-id'] = letter.repeat(11);
            settle();
        },
        copy() {
            controls.readBeforePanel();
            return JSON.parse(controls.exportEvidence({ build: 'P6-1R-0123456789' }, ['layout']));
        }
    };
}

test('no correction touches a chat that theatre mode has placed beside the player, with or without a playlist', () => {
    for (const hasPlaylist of [true, false]) {
        const page = createTheatrePage({ hasPlaylist });
        for (const letter of ['B', 'C', 'D', 'E', 'F']) page.go(letter);
        const { features } = page.status();
        for (const name of ['fullscreenVideo', 'watchColumn', 'chatFit']) {
            assert.deepEqual([name, features[name].state, features[name].failedVideos], [name, 'CONNECTED', 0]);
        }
        const [{ problems, corrections, flags, state }] = page.copy().layout.readings;
        assert.deepEqual(problems, ['PLAYER_NARROW', 'CHAT_BESIDE_PLAYER', 'CHAT_FIXED']);
        assert.match(flags, /^theater .*fixed-panels/);
        assert.ok(state.includes(hasPlaylist ? 'LIST_SHOWN' : 'LIST_NONE'), state);
        assert.match(corrections.chatFit, /^BLOCKED:chat-not-below-player/);
        assert.match(corrections.watchColumn, /^BLOCKED:/);
        const marked = [page.root, ...page.root.querySelectorAll('*')].flatMap((one) => Object.keys(one.attributes));
        assert.deepEqual(marked.filter((name) => /ynv-(column|chat-fit|chat-lift|fullscreen)/.test(name)), []);
    }
});
