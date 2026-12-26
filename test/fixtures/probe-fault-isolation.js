// Run with node test/fixtures/probe-fault-isolation.js.
// Diagnostic experiment for the fault isolation design: one fault at a time, and whether
// the fullscreen correction, which has nothing to do with it, still works. It reports how
// it is; the required behaviour belongs in a test once it has been decided.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createFullscreenPage } = require('./fullscreen-page.js');

const FILES = require('../../manifest.json').content_scripts[0].js;
const FAULT = 'injected';
const url = id => 'https://www.youtube.com/watch?v=' + id.repeat(11);

// without: files that throw while loading. change(window, page): after loading, before content.js.
function start({ without = [], change = () => {} } = {}) {
    const page = createFullscreenPage();
    page.lifecycle.destroy();
    const errors = [];
    const context = vm.createContext({ window: page.window, URL, console, structuredClone });
    page.window.performance = performance; // the fixture has none
    page.window.console = { error: message => errors.push(String(message)) };
    const load = (code, filename) => {
        try {
            vm.runInContext(code, context, { filename });
        } catch (error) {
            errors.push(`${path.basename(filename)}: ${error.message}`.slice(0, 70));
        }
    };
    for (const filename of FILES) {
        if (filename.endsWith('/content.js')) change(page.window, page);
        load(without.includes(filename) ? `throw new Error('${FAULT}')` : fs.readFileSync(path.resolve(__dirname, '../..', filename), 'utf8'), filename);
    }
    const attempt = (work) => {
        try {
            work();
        } catch (error) {
            errors.push(`uncaught: ${error.message}`.slice(0, 70));
        }
    };
    const visit = (id) => {
        attempt(() => page.browser.navigate(url(id)));
        page.root.attributes['video-id'] = id.repeat(11);
        attempt(() => page.window.emit('resize'));
        for (let count = 0; count < 3; count += 1) attempt(() => page.wait());
        return page.isApplied();
    };
    visit('A');
    attempt(() => page.enter());
    return { page, errors, visit, isRunning: Boolean(page.window.YouTubeNarrowViewRuntime) };
}

const once = (work) => {
    let isLeft = true;
    return (...args) => {
        if (isLeft) {
            isLeft = false;
            throw new Error(FAULT);
        }
        return work(...args);
    };
};
const always = () => () => { throw new Error(FAULT); };
const wrap = (name, factory, method, make) => (window) => {
    const module = window[`YouTubeNarrowView${name}`];
    const create = module[factory];
    window[`YouTubeNarrowView${name}`] = { ...module, [factory]: (options) => {
        const made = create(options);
        return { ...made, [method]: make(made[method]) };
    } };
};

const cases = [['no fault', {}]];
for (const name of ['chat-fit', 'chat-fit-policy', 'watch-column-policy', 'watch-details-policy', 'landscape-cards-policy',
    'entry-wait', 'native-chat-layout-core', 'surface-color', 'video-content', 'chat-state', 'page-signals']) {
    cases.push([`load: ${name}`, { without: [`src/${name}.js`] }]);
}
cases.push(
    ['read(): throws once', { change: wrap('Adapter', 'createAdapter', 'read', once) }],
    ['read(): always throws', { change: wrap('Adapter', 'createAdapter', 'read', always) }],
    ['getMutationTargets(): always throws', { change: wrap('Adapter', 'createAdapter', 'getMutationTargets', always) }],
    ['getResizeTargets(): always throws', { change: wrap('Adapter', 'createAdapter', 'getResizeTargets', always) }],
    ['readIdentity(): throws once', { change: wrap('Adapter', 'createAdapter', 'readIdentity', once) }],
    ['describeTap(): always throws', { change: wrap('Adapter', 'createAdapter', 'describeTap', always) }],
    ['another policy: always throws', { change: (window) => {
        const { POLICIES } = window.YouTubeNarrowViewCorrections;
        const [name] = Object.keys(POLICIES).filter((key) => key !== 'fullscreenVideo');
        window.YouTubeNarrowViewCorrections = { ...window.YouTubeNarrowViewCorrections, POLICIES: { ...POLICIES, [name]: always() } };
    } }],
    ['another subscriber: always throws', { change: (window) => {
        const { connectCorrections } = window.YouTubeNarrowViewCorrections;
        window.YouTubeNarrowViewCorrections = { ...window.YouTubeNarrowViewCorrections, connectCorrections: (options) => {
            options.lifecycle.subscribe({ result: always() });
            return connectCorrections(options);
        } };
    } }]
);

console.table(cases.map(([fault, options]) => {
    const run = start(options);
    const first = run.isRunning && run.visit('B');
    const next = run.isRunning && run.visit('C');
    return { fault, starts: run.isRunning, corrects: first, afterNextVideo: next, errors: run.errors.length, firstError: run.errors[0] ?? '' };
}));
