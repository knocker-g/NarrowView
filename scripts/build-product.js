// Builds the ZIP of the product from manifest.json: that file, what it refers to, the
// translations, and nothing else. The name tells the version and the content, so
// another content never takes the place of an earlier ZIP.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createZip } = require('./zip.js');

const repository = path.join(__dirname, '..');
const LOCALES = Object.freeze(['en', 'ja']);
const ICON_SIZES = Object.freeze(['16', '32', '48', '128']);
// Everything else in the repository is for development, diagnosis or trials.
const ALLOWED = /^(manifest\.json|src\/[a-z-]+\.(js|css)|_locales\/[a-z]{2}\/messages\.json|icons\/[a-z0-9-]+\.png)$/;
const DIAGNOSTIC = Object.freeze([
    'src/adapter-diagnostics.js', 'src/diagnostics.js', 'src/diagnostic-recorders.js', 'src/compact-export.js',
    'src/overflow-analysis.js'
]);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// Line endings depend on the checkout, so normalize them.
const readText = (root, file) =>
    Buffer.from(fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n'), 'utf8');

function checkIcon(name, size, data) {
    const isPng = data.length > 24 && data.toString('latin1', 1, 4) === 'PNG';
    if (!isPng || data.readUInt32BE(16) !== Number(size) || data.readUInt32BE(20) !== Number(size)) {
        throw new Error(`${name} is not a PNG of ${size}px`);
    }
}

// The product does not ship without its icon: all sizes are needed, and the same for its button.
// Without an action a browser makes one up that is switched off, and shows the icon in grey.
function collectIcons(root, { icons = {}, action }) {
    if (Object.keys(icons).join() !== ICON_SIZES.join()) throw new Error(`icons need the sizes ${ICON_SIZES.join(', ')}`);
    if (JSON.stringify(action?.default_icon) !== JSON.stringify(icons)) throw new Error('the action needs the icons of the product');
    return Object.entries(icons).map(([size, name]) => {
        const data = fs.readFileSync(path.join(root, name));
        checkIcon(name, size, data);
        return [name, data];
    });
}

function collectLocales(root, manifestText) {
    const used = [...manifestText.matchAll(/__MSG_(\w+)__/g)].map(([, key]) => key);
    return LOCALES.map((locale) => {
        const name = `_locales/${locale}/messages.json`;
        const data = readText(root, name);
        const messages = JSON.parse(data);
        const missing = used.find((key) => !messages[key]?.message);
        if (missing) throw new Error(`${name} has no ${missing}`);
        return [name, data];
    });
}

function build(root = repository) {
    const manifestData = readText(root, 'manifest.json');
    const manifest = JSON.parse(manifestData);
    const code = manifest.content_scripts.flatMap(({ css = [], js }) => [...css, ...js]);
    const files = [
        ['manifest.json', manifestData], ...collectLocales(root, manifestData.toString('utf8')), ...collectIcons(root, manifest),
        ...code.map((name) => [name, readText(root, name)])
    ];
    const names = files.map(([name]) => name);
    const wrong = names.find((name, index) => !ALLOWED.test(name) || DIAGNOSTIC.includes(name) || names.indexOf(name) !== index);
    if (wrong) throw new Error(`${wrong} does not belong in the product`);
    const zip = createZip(files);
    const hash = sha256(zip);
    return { files, zip, hash, name: `narrow-view-${manifest.version}-${hash.slice(0, 10)}` };
}

if (require.main === module) {
    const { files, zip, hash, name } = build();
    const output = path.join(repository, 'dist', name);
    for (const [file, data] of files) {
        fs.mkdirSync(path.dirname(path.join(output, file)), { recursive: true });
        fs.writeFileSync(path.join(output, file), data);
    }
    fs.writeFileSync(`${output}.zip`, zip);
    console.log(`files  ${files.length}\nzip    ${output}.zip\nsha256 ${hash}`);
}

module.exports = { build };
