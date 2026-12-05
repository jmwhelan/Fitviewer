'use strict';
// Host-only validation through the pinned Store reader and installer validators.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const root = path.resolve(__dirname, '..');
const store = path.resolve(root, '../mgu-store');
const version = JSON.parse(fs.readFileSync(path.join(root, 'apps/fitviewer_dashcam/app.json'), 'utf8')).version;
const usb = path.resolve(process.argv[2] || path.join(root, 'dist/fitviewer-usb-' + version));
const sources = require(path.join(store, 'native/mgu-updater/js/sources'));

async function main() {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-release-'));
    try {
        const mounts = path.join(temporary, 'mounts');
        fs.writeFileSync(mounts, '/dev/mock ' + usb + ' vfat rw 0 0\n');
        const found = sources.usbSources(mounts, [path.dirname(usb)]);
        assert.strictEqual(found.length, 1);
        const reader = sources.reader(Object.assign({ type: 'usb' }, found[0]), {});
        const catalog = await reader.catalog();
        assert.strictEqual(catalog.components.length, 2);
        const installer = path.join(store, 'deploy/unit/mgu-deploy.js');
        const source = fs.readFileSync(installer, 'utf8');
        assert(source.endsWith('process.exit(main());\n'));
        const context = { require: createRequire(installer), process, console, Buffer,
            __dirname: path.dirname(installer), __filename: installer };
        vm.createContext(context);
        // Load definitions only; never invoke installer main or vehicle operations.
        vm.runInContext(source.replace(/process\.exit\(main\(\)\);\s*$/, ''), context);
        for (const entry of catalog.components) {
            assert.strictEqual(entry.version, version);
            const bytes = await reader.artifact(entry);
            assert.strictEqual(bytes.length, entry.artifact.size);
            assert.strictEqual(crypto.createHash('sha256').update(bytes).digest('hex'), entry.artifact.sha256);
            const file = path.join(found[0].root, entry.artifact.name);
            const validated = context.validateArtifact(file, temporary);
            assert.strictEqual(validated.id, entry.id);
            assert.strictEqual(validated.version, entry.version);
        }
        console.log('Store USB discovery, catalog, artifact sizes/hashes and both installer validators passed');
    } finally {
        fs.rmSync(temporary, { recursive: true, force: true });
    }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
