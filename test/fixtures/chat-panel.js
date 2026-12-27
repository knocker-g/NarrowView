// The box that holds the chat beside the fullscreen player, as src/fullscreen-chat.css
// changes it, and on demand the playlist or another panel, as src/fullscreen-playlist.css and
// src/fullscreen-panel.css do. The page lays out both in one row, so the player gets what the panel leaves.
const { FakeElement } = require('./fake-browser.js');

function addChatPanel({ root, player, chat, iframe, document }, { isEffective = true, playlist: hasPlaylist = false, info: hasInfo = false } = {}) {
    const state = { isEffective, isPlayerFollowing: true };
    const panel = new FakeElement('div', { id: 'panels-full-bleed-container' });
    chat.detach();
    panel.append(chat);
    root.append(panel);
    const playlist = new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist' });
    if (hasPlaylist) panel.append(playlist);
    const heading = new FakeElement('ytd-engagement-panel-title-header-renderer');
    const info = new FakeElement('div', { id: 'panels', children: [new FakeElement('ytd-engagement-panel-section-list-renderer', { children: [heading] })] });
    if (hasInfo) panel.append(info);
    const base = new Map([player, chat, iframe, playlist, info].map((element) => [element, element.rect]));
    const isFullscreen = () => document.fullscreenElement === document && document.clientWidth > document.clientHeight;
    const readFor = (name) => (state.isEffective && isFullscreen() && panel.getAttribute(`data-ynv-fullscreen-${name}`) === 'active'
        ? Number.parseFloat(panel.style.getPropertyValue(`--ynv-fs-${name}-width`)) : null);
    const readWidth = () => readFor('chat') ?? readFor('playlist') ?? readFor('panel');
    const ownPanel = () => {
        const [[top, left, , height], own] = [base.get(player), base.get(chat) ?? base.get(playlist) ?? base.get(info)];
        return own && (isFullscreen() ? [top, own[1], own[2], height] : [top, left, 0, 0]);
    };
    const define = (element, get) => Object.defineProperty(element, 'rect', { get, set: (rect) => base.set(element, rect), configurable: true });
    const panelRect = () => {
        const own = ownPanel();
        const width = own && readWidth();
        return width ? [own[0], own[1] + own[2] - width, width, own[3]] : own;
    };
    define(panel, panelRect);
    // As wide as the box in any case, and filling it where the box is marked for it.
    const inPanel = (element, name) => {
        const own = base.get(element);
        if (!own || !readWidth()) return own;
        const box = panelRect();
        return readFor(name) ? box : [own[0], box[1], box[2], own[3]];
    };
    for (const element of [chat, iframe]) define(element, () => inPanel(element, 'chat'));
    define(playlist, () => inPanel(playlist, 'playlist'));
    define(info, () => inPanel(info, 'panel'));
    define(player, () => {
        const [top, left, width, height] = base.get(player);
        const isBeside = panelRect() && readWidth() && state.isPlayerFollowing;
        return [top, left, isBeside ? panelRect()[1] - left : width, height];
    });
    return { state, panel, playlist, info };
}

module.exports = { addChatPanel };
