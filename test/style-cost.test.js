// What a style sheet may not ask for, because the browser would answer it again for everything
// that comes into the page or goes. Comments that fly over a video are such things, many in a
// second: with the rules below all of the page was styled anew for each of them, ten times
// as much work as without the extension (measured in Chrome 159, a page held upright).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = path.join(__dirname, '../src');
const files = fs.readdirSync(SOURCE).filter((name) => name.endsWith('.css'));

// The parts of a selector: { text, has: [what each :has() asks for], after: what follows the first one }.
function readHas(selector) {
    const found = [];
    for (let start = selector.indexOf(':has('); start >= 0; start = selector.indexOf(':has(', start + 1)) {
        let depth = 0;
        let end = start + 4;
        do {
            if (selector[end] === '(') depth += 1;
            if (selector[end] === ')') depth -= 1;
            end += 1;
        } while (depth > 0);
        found.push({ before: selector.slice(0, start), inside: selector.slice(start + 5, end - 1), after: selector.slice(end) });
    }
    return found;
}
const rulesOf = (name) => {
    const css = fs.readFileSync(path.join(SOURCE, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{/g)].map(([, text]) => text.trim()).filter((text) => text && !text.startsWith('@'));
};
const all = files.flatMap((name) => rulesOf(name).map((selector) => ({ name, selector, parts: readHas(selector) }))).filter(({ parts }) => parts.length);
const lastOf = (text) => text.split(/[\s>+~]+(?![^(]*\))/).at(-1);

test('there are such rules, and each is read as it is', () => {
    assert.ok(all.length > 20);
    assert.deepEqual(readHas('a:has(> b:not(.c)) > d'), [{ before: 'a', inside: '> b:not(.c)', after: ' > d' }]);
});

test('nothing without a name to the right of what is asked for', () => {
    for (const { name, selector, parts } of all) {
        for (const { after } of parts) assert.doesNotMatch(after.replace(/\[[^\]]*\]/g, ''), /\*/, `${name}: ${selector}`);
    }
});

test('the root of the page is never asked for what is in it', () => {
    for (const { name, selector, parts } of all) {
        for (const { before } of parts) assert.doesNotMatch(lastOf(before), /^(?::root|html|body)/, `${name}: ${selector}`);
    }
});

test('what is asked for is there, and not what is missing; but for one, in the row of the buttons', () => {
    const missing = all.filter(({ parts }) => parts.some(({ inside }) => inside.includes(':not(')));
    assert.deepEqual([...new Set(missing.map(({ name }) => name))], ['touch-controls.css']);
    for (const { selector } of missing) assert.match(selector, /^#movie_player\[data-ynv-button-hints\]\.ytp-touch-mode/);
});
