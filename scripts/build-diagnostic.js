// Builds dist/narrow-view-1.1.0-rc10-diagnostic.zip from trial/manifest.json. The
// D3 definition remains for the tests. The other ZIPs in dist/ are older, kept versions.
// The product is built by build-product.js.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createZip } = require('./zip.js');

const BUILDS = Object.freeze({
    'D3': { manifest: 'diagnostic/manifest.json', name: 'youtube-narrow-view-diagnostic-D3' },
    'P6-7E-R10': { manifest: 'trial/manifest.json', name: 'narrow-view-1.1.0-rc10-diagnostic' }
});
const TARGET = 'P6-7E-R10';
const BUILD_INFO = 'diagnostic/build-info.js';
const repository = path.join(__dirname, '..');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// Line endings depend on the checkout, so normalize them.
const readText = (file) => fs.readFileSync(path.join(repository, file), 'utf8').replaceAll('\r\n', '\n');

function collectFiles(target) {
    const manifestText = readText(BUILDS[target].manifest);
    const scripts = JSON.parse(manifestText).content_scripts.flatMap(({ css = [], js }) => [...css, ...js]);
    const files = [['manifest.json', manifestText],
        ...scripts.filter((file) => file !== BUILD_INFO).map((file) => [file, readText(file)])];
    const buildId = `${target}-${sha256(JSON.stringify(files)).slice(0, 10)}`;
    files.push([BUILD_INFO, `window.YouTubeNarrowViewDiagnosticBuild = '${buildId}';\n`]);
    return { buildId, files: files.map(([name, text]) => [name, Buffer.from(text, 'utf8')]) };
}

function build(target) {
    const { buildId, files } = collectFiles(target);
    return { buildId, files, zip: createZip(files) };
}

if (require.main === module) {
    const { buildId, files, zip } = build(TARGET);
    const output = path.join(repository, 'dist', BUILDS[TARGET].name);
    fs.rmSync(output, { recursive: true, force: true });
    for (const [name, data] of files) {
        fs.mkdirSync(path.dirname(path.join(output, name)), { recursive: true });
        fs.writeFileSync(path.join(output, name), data);
    }
    fs.writeFileSync(`${output}.zip`, zip);
    console.log(`build  ${buildId}\nzip    ${output}.zip\nsha256 ${sha256(zip)}`);
}

module.exports = { TARGET, build };
