// Loads the product as its manifest does, into the page of another fixture, and lets a
// test break one part of it.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repository = path.join(__dirname, '../..');
const FILES = require('../../manifest.json').content_scripts[0].js;

// missing: files that throw while loading. edit: file -> code => code.
// Returns what the browser's console would show.
function loadProduct(window, { missing = [], edit = {} } = {}) {
    const told = [];
    window.performance ??= performance;
    window.console = { error: (message) => told.push(String(message)) };
    const context = vm.createContext({ window, URL, structuredClone });
    for (const file of FILES) {
        const source = fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');
        const code = missing.includes(file) ? "throw new Error('injected')" : edit[file]?.(source) ?? source;
        if (edit[file] && code === source) throw new Error(`nothing edited in ${file}`);
        try {
            vm.runInContext(code, context, { filename: file });
        } catch (error) {
            told.push(`${path.basename(file)}: ${error.message}`);
        }
    }
    return told;
}

// Puts code at the start of a function, or after any other text that is there once.
const insertAfter = (text, code) => (source) => {
    if (source.split(text).length !== 2) throw new Error(`not there once: ${text}`);
    return source.replace(text, () => `${text} ${code}`);
};

module.exports = { FILES, loadProduct, insertAfter };
