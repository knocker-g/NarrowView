// The box that holds the chat beside the fullscreen player, as src/fullscreen-chat.css
// changes it. The page lays out both in one row, so the player gets what the panel leaves.
const { FakeElement } = require('./fake-browser.js');

function addChatPanel({ root, player, chat, iframe, document }, { isEffective = true } = {}) {
    const state = { isEffective, isPlayerFollowing: true };
    const panel = new FakeElement('div', { id: 'panels-full-bleed-container' });
    chat.detach();
    panel.append(chat);
    root.append(panel);
    const base = new Map([player, chat, iframe].map((element) => [element, element.rect]));
    const isFullscreen = () => document.fullscreenElement === document && document.clientWidth > document.clientHeight;
    const readWidth = () => (state.isEffective && isFullscreen() && panel.getAttribute('data-ynv-fullscreen-chat') === 'active'
        ? Number.parseFloat(panel.style.getPropertyValue('--ynv-fs-chat-width')) : null);
    const ownPanel = () => {
        const [[top, left, , height], own] = [base.get(player), base.get(chat)];
        return own && (isFullscreen() ? [top, own[1], own[2], height] : [top, left, 0, 0]);
    };
    const define = (element, get) => Object.defineProperty(element, 'rect', { get, set: (rect) => base.set(element, rect), configurable: true });
    const panelRect = () => {
        const own = ownPanel();
        const width = own && readWidth();
        return width ? [own[0], own[1] + own[2] - width, width, own[3]] : own;
    };
    define(panel, panelRect);
    for (const element of [chat, iframe]) define(element, () => (base.get(element) && readWidth() ? panelRect() : base.get(element)));
    define(player, () => {
        const [top, left, width, height] = base.get(player);
        const isBeside = readWidth() && state.isPlayerFollowing;
        return [top, left, isBeside ? panelRect()[1] - left : width, height];
    });
    return { state, panel };
}

module.exports = { addChatPanel };
