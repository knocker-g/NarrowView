// Builds dist/narrow-view-trial-<TARGET>-product.zip: the files of the product without any
// diagnosis, for a trial on a device. Only the manifest differs, by its name and version,
// so that it cannot be mistaken for the released product.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createZip } = require('./zip.js');
const product = require('./build-product.js');
const { TARGET } = require('./build-diagnostic.js');

const repository = path.join(__dirname, '..');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function build(root = repository) {
    const [[, manifestData], ...files] = product.build(root).files;
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'trial/manifest.json'), 'utf8'));
    const contents = [manifestData.toString('utf8'), version, ...files.map(([name, data]) => [name, sha256(data)])];
    const buildId = `${TARGET}-product-${sha256(JSON.stringify(contents)).slice(0, 10)}`;
    const manifest = {
        ...JSON.parse(manifestData), name: `Narrow View Trial ${TARGET} (product)`, version, version_name: buildId
    };
    const all = [['manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')], ...files];
    return { buildId, files: all, zip: createZip(all), name: `narrow-view-trial-${TARGET}-product` };
}

if (require.main === module) {
    const { buildId, files, zip, name } = build();
    const output = path.join(repository, 'dist', name);
    fs.rmSync(output, { recursive: true, force: true });
    for (const [file, data] of files) {
        fs.mkdirSync(path.dirname(path.join(output, file)), { recursive: true });
        fs.writeFileSync(path.join(output, file), data);
    }
    fs.writeFileSync(`${output}.zip`, zip);
    console.log(`build  ${buildId}\nzip    ${output}.zip\nsha256 ${sha256(zip)}`);
}

module.exports = { build };
