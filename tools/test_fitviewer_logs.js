'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const app = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { diagnostics, clean, startLogSettings, COUNT, LIMIT } = require(path.join(app, 'diagnostics'));

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-logs-'));
    try {
        const log = diagnostics(dir, '0.4.6');
        await log.ready;
        log.record('lease_expired', { mode: 'live', reason: 'heartbeat_timeout', stage: 'download', detail: 'http_status', httpStatus: 404, workerExit: 2, totalBytes: 1234, password: 'SECRET', uri: 'PRIVATE_URL', path: 'PRIVATE_CLIP' });
        log.record('SECRET', { errorCode: 'SECRET' });
        const camera = log.camera({ configuration: () => ({}), probeIdentity: () => ({ cancel() {}, result: Promise.reject({ code: 'network', message: 'SECRET', networkCode: 'ECONNREFUSED' }) }) });
        try { await camera.probeIdentity().result; } catch (error) { assert.strictEqual(error.code, 'network'); }
        assert.strictEqual(log.events().length, 2);
        let contents = JSON.stringify(log.snapshot());
        assert(!/SECRET|PRIVATE/.test(contents));
        assert(contents.indexOf('ECONNREFUSED') >= 0);
        assert(contents.indexOf('http_status') >= 0 && contents.indexOf('404') >= 0 && contents.indexOf('workerExit') >= 0);
        assert(await log.flush());
        const filename = path.join(dir, 'fitviewer-diagnostics.json');
        assert.strictEqual(fs.statSync(filename).mode & 0o777, 0o600);
        assert(fs.statSync(filename).size < LIMIT);
        const reloaded = diagnostics(dir, '0.4.6'); await reloaded.ready;
        assert.strictEqual(reloaded.events().length, 2);
        // A simulated restarted instance may schedule schema normalization.
        // Finish it before the original fixture writes the same staging path.
        assert(await reloaded.flush());
        log.toggle(); await log.flush();
        const disabled = diagnostics(dir, '0.4.6');
        disabled.record('decoder_failed');
        await disabled.ready; await disabled.flush();
        assert.strictEqual(disabled.enabled(), false);
        assert(!disabled.events().some((event) => event.code === 'decoder_failed'));
        log.toggle();
        for (let i = 0; i < COUNT + 50; i++) log.record('helper_error', { errno: 'ENOENT', errorCode: 'SECRET' });
        assert.strictEqual(log.events().length, COUNT);
        assert(await log.flush());
        contents = fs.readFileSync(filename, 'utf8'); assert(!contents.includes('SECRET')); assert(Buffer.byteLength(contents) < LIMIT);
        const app = new EventEmitter(), buttons = {}, labels = {}, visible = {};
        let screen = 'LOGS', exports = 0, reply = { code: 'saved', file: 'fitviewer-log-20261202T120000Z-1234abcd.txt' };
        const ui = { onClick: (id, fn) => { buttons[id] = fn; }, text: (id, value) => { labels[id] = value; },
            enabled() {}, visible: (id, value) => { visible[id] = value; }, isVisible: (name) => name === screen,
            hasFocus: (name) => name === screen, open: (name) => { screen = name; } };
        let driveStatus = { code: 'ok', drives: [{ id: 'usb-' + 'a'.repeat(16), label: 'USB drive' }] };
        function send(request) {
            if (request.op === 'status') return { result: Promise.resolve(driveStatus) };
            exports++; assert.strictEqual(request.events.length, COUNT); assert(!/SECRET|PRIVATE/.test(JSON.stringify(request)));
            return { result: Promise.resolve(reply) };
        }
        startLogSettings({ app, ui }, log, send);
        buttons.OPEN_LOGS();
        buttons.LOG_VIEW();
        assert.strictEqual(screen, 'LOG_VIEWER'); assert(labels.LOG_ROW_0.indexOf('helper error') >= 0);
        buttons.LOG_NEXT(); assert(labels.LOG_PAGE.startsWith('Page 2'));
        screen = 'LOGS'; await buttons.LOG_EXPORT();
        assert.strictEqual(screen, 'LOG_USB'); assert(visible.LOG_USB_0);
        await buttons.LOG_USB_0(); assert.strictEqual(exports, 1); assert(labels.LOG_USB_STATUS.startsWith('Saved: FitViewer-logs/'));
        reply = { code: 'readonly' }; await buttons.LOG_USB_0(); assert(labels.LOG_USB_STATUS.includes('read-only'));
        screen = 'MAIN'; await buttons.LOG_USB_0(); assert.strictEqual(exports, 2);
        screen = 'LOG_USB';
        for (const pair of [['readonly', 'read-only'], ['unsupported', 'could not be verified'], ['not_mounted', 'No mounted USB']]) {
            driveStatus = { code: 'ok', drives: [], reason: pair[0] };
            await buttons.LOG_USB_REFRESH();
            assert(labels.LOG_USB_STATUS.includes(pair[1])); assert.strictEqual(visible.LOG_USB_0, false);
        }
        driveStatus = { code: 'ok', reason: 'readonly', drives: [{ id: 'usb-' + 'a'.repeat(16), label: 'Read-only USB' }] };
        await buttons.LOG_USB_REFRESH();
        assert.strictEqual(visible.LOG_USB_0, true); assert.strictEqual(exports, 2);
        assert(labels.LOG_USB_STATUS.includes('made writable'));
        reply = { code: 'saved', file: 'fitviewer-log-20261202T120000Z-1234abcd.txt' };
        await buttons.LOG_USB_0(); assert.strictEqual(exports, 3);
        assert(labels.LOG_USB_STATUS.startsWith('Saved: FitViewer-logs/'));
        driveStatus = { code: 'invalid' }; await buttons.LOG_USB_REFRESH();
        assert(labels.LOG_USB_STATUS.includes('could not inspect'));
        screen = 'LOGS'; buttons.LOG_CLEAR(); assert.strictEqual(log.events().length, 0); assert(await log.flush());
        app.emit('shutdown'); await log.flush();
        const broken = diagnostics(path.join(dir, 'not-present'), '0.4.6'); await broken.ready;
        broken.record('helper_error'); assert.strictEqual(await broken.flush(), false); assert(broken.storageFailed());
        assert.strictEqual(broken.events().length, 1);
        fs.writeFileSync(filename, 'x'.repeat(LIMIT + 1));
        const oversized = diagnostics(dir, '0.4.6'); await oversized.ready; assert.deepStrictEqual(oversized.events(), []);
        assert.strictEqual(clean({ code: 'SECRET' }), null);
        console.log('Bounded private logging, error capture, persistence, UI and USB copy controls passed on ' + process.version);
    } finally {
        fs.readdirSync(dir).forEach((file) => fs.unlinkSync(path.join(dir, file)));
        fs.rmdirSync(dir);
    }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
