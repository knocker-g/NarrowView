// A single column with a playlist and a chat below the video, in the box that the page has for
// both, laid out as src/page-order.css does: the page's own order, or the chat first.
const { FakeElement, watchRoot, createBrowser, createConnectedRuntime, allowWrites } = require('./fake-browser.js');

const urlOf = (letter) => `https://www.youtube.com/watch?v=${letter.repeat(11)}`;

function createOrderPage({ view = [411, 757], hasPlaylist = true, isFinger = true } = {}) {
    const root = watchRoot('AAAAAAAAAAA');
    root.attributes['is-single-column'] = '';
    const [player, chat, iframe, details] = ['#movie_player', 'ytd-live-chat-frame', 'iframe', 'ytd-watch-metadata'].map((selector) => root.querySelector(selector));
    [chat, details].forEach((element) => element.detach());
    const block = new FakeElement('div', { id: 'chat-container', children: [chat] });
    const playlist = new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist' });
    const below = new FakeElement('div', { id: 'below', children: [playlist, block, details] });
    root.append(below);
    const browser = createBrowser({ href: urlOf('A'), root, width: view[0], height: view[1] });
    const { window, document } = browser;
    Object.assign(document, { clientWidth: view[0], scrollWidth: view[0], activeElement: null });
    window.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' && page.isFinger });
    const page = { isFinger, hasPlaylist, listHeight: 460, chatHeight: 400, isEffective: true, chatWidth: null };
    [root, ...root.querySelectorAll('*')].forEach(allowWrites);

    const isMarked = () => root.getAttribute('data-ynv-page-order') === 'active';
    const isFirst = () => page.isEffective && isMarked() && page.isFinger && !document.fullscreenElement && window.innerWidth < window.innerHeight &&
        root.getAttribute('is-single-column') !== null && !(root.getAttribute('theater') !== null && root.getAttribute('fixed-panels') !== null);
    const boxes = () => {
        const list = page.hasPlaylist ? page.listHeight : 0;
        const width = window.innerWidth - 24;
        const [chatTop, listTop] = isFirst() ? [296, 296 + page.chatHeight] : [296 + list, 296];
        return {
            player: [56, 0, window.innerWidth, 240], below: [296, 12, width, 2000], details: [296 + list + page.chatHeight, 12, width, 400],
            chat: page.chatHeight ? [chatTop, 12, page.chatWidth ?? width, page.chatHeight] : null, playlist: list ? [listTop, 12, width, list] : null
        };
    };
    for (const [element, name] of [[player, 'player'], [player.children[0], 'player'], [below, 'below'], [block, 'chat'], [chat, 'chat'], [iframe, 'chat'], [playlist, 'playlist'], [details, 'details']]) {
        Object.defineProperty(element, 'rect', { get: () => boxes()[name], set() {} });
    }
    const { lifecycle } = createConnectedRuntime(browser);
    let sizes = '';
    return Object.assign(page, {
        browser, window, document, root, player, chat, iframe, playlist, below, block, lifecycle, isMarked,
        isOrdered: () => isMarked() && boxes().chat[0] < boxes().playlist[0],
        // Runs frames and sizes until the page is quiet. Timers wait.
        settle(limit = 60) {
            for (let count = 0; count < limit; count += 1) {
                const next = JSON.stringify(boxes());
                if (next !== sizes) {
                    sizes = next;
                    [...browser.observers.resize].forEach((observer) => observer.callback([]));
                } else if (browser.frames.size) browser.runFrame();
                else return;
            }
            throw new Error('the page never becomes quiet');
        },
        wait(limit = 20) {
            page.settle();
            for (let count = 0; count < limit; count += 1) {
                if (!browser.timers.size) return;
                browser.runTimers();
                page.settle();
            }
            throw new Error('timers never stop');
        },
        turn([width, height]) {
            Object.assign(window, { innerWidth: width, innerHeight: height });
            Object.assign(document, { clientWidth: width, clientHeight: height });
            Object.assign(window.screen, { width, height });
            window.emit('resize');
        }
    });
}

module.exports = { createOrderPage };
