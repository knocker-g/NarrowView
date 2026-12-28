// Deterministic synthetic browser for unit tests. Not a YouTube replica: it
// proves logic, not real selectors, layout or event timing.
const adapterModule = require('../../src/youtube-adapter.js');
const { createDiagnosticReads } = require('../../src/adapter-diagnostics.js');
const pageTarget = require('../../src/page-target.js');
const layoutSnapshot = require('../../src/layout-snapshot.js');
const featureCapability = require('../../src/feature-capability.js');
const { createLifecycle } = require('../../src/lifecycle.js');

const forbidWrite = (name) => () => { throw new Error(`page write: ${name}`); };

class FakeElement {
    constructor(tag, { id = '', classes = [], attributes = {}, rect = [0, 0, 100, 100], scrollWidth, children = [] } = {}) {
        this.nodeType = 1;
        this.tag = tag;
        this.id = id;
        this.classes = classes;
        this.attributes = attributes;
        this.rect = rect; // [top, left, width, height], or null when not rendered
        this.clientWidth = rect ? rect[2] : 0;
        this.scrollWidth = scrollWidth ?? this.clientWidth;
        this.clientHeight = rect ? rect[3] : 0;
        this.scrollHeight = this.clientHeight;
        this.parentNode = null;
        this.children = [];
        children.forEach((child) => this.append(child));
        // Any style access is treated as a presentation change.
        Object.defineProperty(this, 'style', { get: forbidWrite('style'), configurable: true });
    }

    get localName() { return this.tag; }
    get offsetWidth() { return this.clientWidth; }
    get offsetHeight() { return this.clientHeight; }
    checkVisibility() { return this.visible ?? true; }
    contains(node) {
        for (let current = node; current; current = current.parentNode) if (current === this) return true;
        return false;
    }

    // Moves the box the way a layout would.
    place(rect) {
        this.rect = rect;
        this.clientWidth = rect ? rect[2] : 0;
        this.clientHeight = rect ? rect[3] : 0;
    }

    // Fixture-side tree edits (they stand for YouTube, not for the extension).
    append(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    detach() {
        this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
        this.parentNode = null;
    }

    matches(selectors) {
        return selectors.split(',').some((raw) => {
            if (raw.trim() === '*') return true;
            const marker = /^\*\[([\w-]+)\]$/.exec(raw.trim());
            if (marker) return this.getAttribute(marker[1]) !== null;
            const holding = /^\*\[([\w-]+)\*="([^"]+)"\]$/.exec(raw.trim());
            if (holding) return (this.getAttribute(holding[1]) ?? '').includes(holding[2]);
            const inside = /^(.+) > ([^ ]+)$/.exec(raw.trim());
            if (inside) return this.matches(inside[2]) && Boolean(this.parentNode?.matches?.(inside[1]));
            const without = /^(.+):not\(([^()]+)\)$/.exec(raw.trim());
            if (without) return this.matches(without[1]) && !this.matches(without[2]);
            const within = /^([^ ]+) ([^ ]+)$/.exec(raw.trim());
            if (within) {
                if (!this.matches(within[2])) return false;
                for (let box = this.parentNode; box; box = box.parentNode) if (box.matches(within[1])) return true;
                return false;
            }
            const having = /^([\w-]*)\[([\w-]+)(?:="([^"]*)")?\]$/.exec(raw.trim());
            if (having) return (!having[1] || having[1] === this.tag) && this.getAttribute(having[2]) !== null && (having[3] === undefined || this.getAttribute(having[2]) === having[3]);
            const match = /^([\w-]+)?(?:#([\w-]+))?(?:\.([\w-]+))?$/.exec(raw.trim());
            if (!match) throw new Error(`unsupported fixture selector: ${raw}`);
            const [, tag, id, className] = match;
            return (!tag || tag === this.tag) && (!id || id === this.id) &&
                (!className || this.classes.includes(className));
        });
    }

    querySelectorAll(selectors) {
        return this.children.flatMap((child) => [
            ...(child.matches(selectors) ? [child] : []),
            ...child.querySelectorAll(selectors)
        ]);
    }

    querySelector(selectors) { return this.querySelectorAll(selectors)[0] ?? null; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    getClientRects() { return this.rect ? [this.rect] : []; }
    getBoundingClientRect() {
        const [top, left, width, height] = this.rect ?? [0, 0, 0, 0]; // as a browser does
        return { top, left, width, height };
    }

    // A listener on a node of the page changes nothing that can be seen.
    addEventListener(type, listener, options) { (this.listeners ??= []).push({ type, listener, options }); }
    removeEventListener(type, listener) {
        this.listeners = (this.listeners ?? []).filter((own) => own.type !== type || own.listener !== listener);
    }

    get contentDocument() { throw new Error('iframe access'); }
    get contentWindow() { throw new Error('iframe access'); }
}
for (const name of ['setAttribute', 'removeAttribute', 'appendChild', 'remove', 'click', 'dispatchEvent', 'focus', 'scrollTo']) {
    FakeElement.prototype[name] = forbidWrite(name);
}

// Lifts the write ban for one element and counts the writes it receives.
function allowWrites(element) {
    const { attributes } = element;
    const parse = () => new Map((attributes.style ?? '').split(';').filter(Boolean)
        .map((part) => part.split(':').map((text) => text.trim())));
    const store = (map) => { attributes.style = [...map].map(([name, value]) => `${name}: ${value};`).join(' '); };
    const classes = () => (attributes.class ?? '').split(' ').filter(Boolean);
    element.writes = 0;
    const counted = (write) => (...args) => { element.writes += 1; return write(...args); };
    element.setAttribute = counted((name, value) => { attributes[name] = String(value); });
    element.removeAttribute = counted((name) => { delete attributes[name]; });
    element.classList = {
        contains: (name) => classes().includes(name),
        add: counted((name) => { attributes.class = [...classes(), name].join(' '); }),
        remove: counted((name) => { attributes.class = classes().filter((item) => item !== name).join(' '); })
    };
    Object.defineProperty(element, 'style', { configurable: true, value: {
        getPropertyValue: (name) => parse().get(name) ?? '',
        setProperty: counted((name, value) => store(parse().set(name, value))),
        removeProperty: counted((name) => { const map = parse(); map.delete(name); store(map); })
    } });
    return element;
}

// EventTarget that also reports how many listeners are attached.
class CountingTarget extends EventTarget {
    listenerCount = 0;
    addEventListener(...args) { this.listenerCount += 1; super.addEventListener(...args); }
    removeEventListener(...args) { this.listenerCount -= 1; super.removeEventListener(...args); }
    emit(type) { this.dispatchEvent(new Event(type)); }
}

function watchRoot(videoId, { chat = true, playlist = false, omit = [] } = {}) {
    const children = [
        new FakeElement('div', {
            id: 'movie_player',
            rect: [56, 0, 412, 232],
            children: [new FakeElement('video', { classes: ['html5-main-video'], rect: [56, 0, 412, 232] })]
        }),
        new FakeElement('ytd-watch-metadata', { rect: [300, 0, 412, 180], scrollWidth: 500 }),
        ...(chat ? [chatFrame()] : []),
        ...(playlist ? [new FakeElement('ytd-playlist-panel-renderer', { id: 'playlist' })] : [])
    ].filter((child) => !omit.includes(child.tag));
    return new FakeElement('ytd-watch-flexy', { attributes: { 'video-id': videoId }, rect: [56, 0, 412, 2000], children });
}

function chatFrame() {
    return new FakeElement('ytd-live-chat-frame', {
        id: 'chat',
        rect: [420, 0, 412, 500],
        children: [new FakeElement('iframe', { id: 'chatframe', rect: [420, 0, 412, 500] })]
    });
}

function createBrowser({ href, root = null, visualViewport = true, navigation = true, width = 412, height = 900 }) {
    const window = new CountingTarget();
    const manager = new FakeElement('ytd-page-manager');
    if (root) manager.append(root);
    const app = new FakeElement('ytd-app', { children: [manager] });
    const body = new FakeElement('body', { children: [app] });
    const document = new FakeElement('html', { rect: [0, 0, width, 5000], scrollWidth: 980, children: [body] });
    Object.assign(document, { body, documentElement: document, scrollingElement: document });

    const documentListeners = new Map();
    Object.assign(document, {
        clientHeight: height,
        fullscreenElement: null,
        topmost: null, // what elementFromPoint reports
        elementsFromPoint: () => (document.topmost ? [document.topmost] : []),
        elementFromPoint: (x, y) => document.elementsFromPoint(x, y)[0] ?? null,
        addEventListener(type, listener) {
            documentListeners.set(type, (documentListeners.get(type) ?? new Set()).add(listener));
        },
        removeEventListener(type, listener) { documentListeners.get(type)?.delete(listener); }
    });

    const frames = new Map();
    const timers = new Map();
    let timerId = 0;
    const allFrames = [];
    const observers = { mutation: new Set(), resize: new Set() };
    const fakeObserver = (active) => class {
        constructor(callback) { this.callback = callback; this.targets = new Map(); }
        observe(target, options) { this.targets.set(target, options); active.add(this); }
        unobserve(target) { this.targets.delete(target); }
        disconnect() { this.targets.clear(); active.delete(this); }
    };

    Object.assign(window, {
        document,
        location: { href },
        innerWidth: width,
        innerHeight: height,
        scrollX: 0,
        scrollY: 0,
        screen: {
            width, height, orientation: Object.assign(new CountingTarget(), { type: 'portrait-primary' })
        },
        devicePixelRatio: 2,
        getComputedStyle: (element) => ({ objectFit: 'contain', objectPosition: '50% 50%', overflowX: 'visible', opacity: '1', ...element.computed }),
        navigation: navigation ? new CountingTarget() : undefined,
        visualViewport: visualViewport
            ? Object.assign(new CountingTarget(), { width, height, offsetTop: 0, offsetLeft: 0, scale: 1 })
            : undefined,
        MutationObserver: fakeObserver(observers.mutation),
        ResizeObserver: fakeObserver(observers.resize),
        requestAnimationFrame(callback) {
            allFrames.push(callback);
            frames.set(allFrames.length, callback);
            return allFrames.length;
        },
        cancelAnimationFrame(id) { frames.delete(id); },
        setTimeout(callback, delay) {
            timers.set(timerId += 1, { callback, delay });
            return timerId;
        },
        clearTimeout(id) { timers.delete(id); }
    });

    return {
        window, document, manager, frames, allFrames, observers, timers,
        // The document width decides; innerWidth may differ from it.
        resizeTo(clientWidth, innerWidth = clientWidth) {
            document.clientWidth = clientWidth;
            window.innerWidth = innerWidth;
            window.emit('resize');
        },
        // Enters (or, with null, leaves) fullscreen the way a page would.
        setFullscreen(element) {
            document.fullscreenElement = element;
            this.emitDocument('fullscreenchange');
        },
        // Fires every timer that is due now; returns how many there were.
        runTimers() {
            const due = [...timers.values()];
            timers.clear();
            due.forEach(({ callback }) => callback());
            return due.length;
        },
        runFrame() {
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach((callback) => callback());
        },
        emitDocument(type, target = document, detail = {}) {
            [...(documentListeners.get(type) ?? [])].forEach((listener) => listener({ ...detail, type, target }));
        },
        listenersOf: (type) => [...(documentListeners.get(type) ?? [])],
        navigate(nextHref) {
            window.location.href = nextHref;
            if (window.navigation) window.navigation.emit('currententrychange');
        },
        // Deliver a childList record to every observer covering the parent.
        mutate(parent, { added = [], removed = [] }) {
            const covers = (target, { childList, subtree }) => {
                if (!childList) return false;
                for (let node = parent; node; node = subtree ? node.parentNode : null) {
                    if (node === target) return true;
                }
                return false;
            };
            const record = { type: 'childList', target: parent, addedNodes: added, removedNodes: removed };
            [...observers.mutation]
                .filter((observer) => [...observer.targets].some(([target, options]) => covers(target, options)))
                .forEach((observer) => observer.callback([record]));
        },
        // Sets it and delivers a record to those that observe it. Returns how many do.
        changeAttribute(target, attributeName, value) {
            target.attributes[attributeName] = value;
            const observing = [...observers.mutation].filter((observer) => {
                const { attributes, attributeFilter } = observer.targets.get(target) ?? {};
                return attributes && (!attributeFilter || attributeFilter.includes(attributeName));
            });
            observing.forEach((observer) => observer.callback([{ type: 'attributes', target, attributeName }]));
            return observing.length;
        },
        listenerCount: () => [window, window.navigation, window.visualViewport, window.screen.orientation]
            .reduce((sum, target) => sum + (target?.listenerCount ?? 0), 0) +
            [...documentListeners.values()].reduce((sum, set) => sum + set.size, 0)
    };
}

function createRuntime(browser, options = {}) {
    return createConnectedRuntime(browser, options).lifecycle;
}

function createConnectedRuntime(browser, { trace, readsColumn, readsChat, readsDetails, ...options } = {}) {
    const adapter = adapterModule.createAdapter({ window: browser.window, document: browser.document, diagnose: createDiagnosticReads, trace, readsColumn, readsChat, readsDetails });
    const lifecycle = createLifecycle({
        window: browser.window, adapter, pageTarget, layoutSnapshot, featureCapability, ...options
    });
    return { adapter, lifecycle };
}

module.exports = { FakeElement, watchRoot, chatFrame, createBrowser, createRuntime, createConnectedRuntime, allowWrites };
