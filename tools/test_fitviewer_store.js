// Host-only: pinned MGU Store parsing, dependency and tool packing checks; no install.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), vm = require('vm');
const { createRequire } = require('module');
const root = path.resolve(__dirname, '..'), store = path.resolve(root, '../mgu-store');
const sources = require(path.join(store, 'native/mgu-updater/js/sources'));
const catalogLib = require(path.join(store, 'native/mgu-updater/js/catalog'));
async function main() {
    const catalog = catalogLib.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8'));
    assert.strictEqual(catalog.components.length, 2);
    for (const c of catalog.components) {
        assert.deepStrictEqual(c.mguHmi, ['ID7']);
        const file = path.join(root, 'dist/fitviewer-usb-' + c.version, 'mgu-repo/fitviewer', c.artifact.name);
        const data = fs.readFileSync(file);
        assert.strictEqual(c.artifact.size, data.length);
        assert.strictEqual(c.artifact.sha256, crypto.createHash('sha256').update(data).digest('hex'));
        assert.strictEqual(c.artifact.url, 'https://github.com/jmwhelan/Fitviewer/releases/download/v' + c.version + '/' + c.artifact.name);
    }
    const read = (name) => Promise.resolve().then(() => fs.readFileSync(path.join(root, name))).catch((e) => { e.missing = e.code === 'ENOENT'; throw e; });
    const tree = await sources.repoCatalog(read, 'test-commit', 'test');
    assert.deepStrictEqual(tree.skipped, []);
    assert.strictEqual(tree.components.length, 2);
    const app = tree.components.find((c) => c.id === 'fitviewer_dashcam');
    const helper = tree.components.find((c) => c.id === 'fitviewer-local');
    assert.strictEqual(app.requires['fitviewer-local'], helper.version);
    assert.strictEqual(app.requires['mgu-render'], '0.6.11');
    assert.strictEqual(app.requires['mgu-python'], '1.0.2');
    assert.strictEqual(app.script.network, false);
    assert.deepStrictEqual(app.script.args, ['fitviewer_dashcam', app.version]);
    for (const name of sources.buildPaths(app)) assert(fs.existsSync(path.join(root, name)), name);
    const artifact = await sources.packComponent(helper, sources.walkInside(root, helper.path, 20 << 20));
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-store-'));
    try {
        const file = path.join(temporary, helper.artifact.name); fs.writeFileSync(file, artifact);
        const installer = path.join(store, 'deploy/unit/mgu-deploy.js');
        const context = { require: createRequire(installer), process, console, Buffer, __dirname: path.dirname(installer), __filename: installer };
        vm.createContext(context);
        vm.runInContext(fs.readFileSync(installer, 'utf8').replace(/process\.exit\(main\(\)\);\s*$/, ''), context);
        const result = context.validateArtifact(file, temporary);
        assert.strictEqual(result.id, helper.id); assert.strictEqual(result.version, helper.version);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
    console.log('Pinned Store catalog/repo parsing, dependency order inputs and prebuilt helper validation passed');
    if (process.argv.indexOf('--remote') >= 0) {
        const cp = require('child_process');
        const net = { get(url, headers, name, max) {
            return new Promise((resolve, reject) => cp.execFile('curl', ['-fsSL', '--max-time', '30', url],
                { encoding: null, maxBuffer: max || (20 << 20) }, (error, data) => error ? reject(error) : resolve(data)));
        } };
        net.cached = net.get;
        const remote = sources.reader({ type: 'github', repo: 'jmwhelan/Fitviewer', channel: 'releases', id: 'fitviewer-test' },
            { net, githubApi: 'https://api.github.com', tokenFor: () => '', version: catalog.components[0].version, maxRepoBytes: 50 << 20, maxBuildBytes: 200 << 20 });
        const listed = await remote.catalog();
        assert.strictEqual(listed.mode, 'catalog');
        assert.strictEqual(listed.components.length, 2);
        for (const component of listed.components) {
            const expected = catalog.components.find((c) => c.id === component.id);
            assert(expected);
            assert.strictEqual(component.version, expected.version);
            assert.strictEqual(component.artifact.sha256, expected.artifact.sha256);
            const data = await remote.artifact(component);
            assert.strictEqual(data.length, component.artifact.size);
            assert.strictEqual(crypto.createHash('sha256').update(data).digest('hex'), component.artifact.sha256);
        }
        console.log('Live public GitHub Releases source discovered both components; both downloads matched catalog hashes');
    }

}
main().catch((e) => { console.error(e); process.exitCode = 1; });
