'use strict';
const fs = require('fs');
const { mediaGuard } = require('./media-guard');
const path = require('path');
const net = require('net');

const crypto = require('crypto');
const { clean, CODES, ALLOWED, LIMIT, COUNT, isId, isVersion } = require('./diagnostic-schema');
function mediaFields(value) {
    if (!value || ALLOWED.stage.indexOf(value.stage) < 0 || ALLOWED.detail.indexOf(value.detail) < 0) return {};
    const row = clean(Object.assign({}, value, { code: 'media_failed', time: '2000-01-01T00:00:00.000Z', elapsedMs: 0 }));
    delete row.code; delete row.time; delete row.elapsedMs; delete row.level; delete row.id; delete row.appVersion;
    return row;
}
function diagnostics(directory, version) {
    const file = path.join(directory, 'fitviewer-diagnostics.json');
    let enabled = true, events = [], loaded = false, saving = false, dirty = false, timer = null, failure = false;
    let identityFailure = false;
    const listeners = [], origin = process.hrtime();
    const notify = () => listeners.forEach((fn) => { try { fn(); } catch (error) {} });
    function identify(row, seen) {
        if (!isId(row.id) || seen.has(row.id)) {
            delete row.id;
            for (let attempt = 0; attempt < 4; attempt++) {
                let candidate;
                try { candidate = crypto.randomBytes(16).toString('hex'); } catch (error) { break; }
                if (isId(candidate) && !seen.has(candidate)) { row.id = candidate; break; }
            }
            if (!row.id) identityFailure = true;
        }
        if (row.id) seen.add(row.id);
        if (!row.appVersion) row.appVersion = 'unknown';
        return row;
    }
    function bound() {
        events = events.slice(-COUNT);
        const sizes = events.map((event) => Buffer.byteLength(JSON.stringify(event)));
        let bytes = Buffer.byteLength(JSON.stringify({ schemaVersion: 2, enabled, events: [] })) + 1 +
            sizes.reduce((sum, n) => sum + n, 0) + Math.max(0, events.length - 1);
        while (bytes > LIMIT && events.length) {
            bytes -= sizes.shift() + (events.length > 1 ? 1 : 0);
            events.shift();
        }
    }
    function read() {
        return new Promise((resolve) => fs.stat(file, (error, info) => {
            if (error || !info.isFile() || info.size > LIMIT) return resolve(null);
            fs.readFile(file, 'utf8', (err, body) => {
                try { resolve(err ? null : JSON.parse(body)); } catch (bad) { resolve(null); }
            });
        }));
    }
    const ready = read().then((saved) => {
        if (saved && typeof saved.enabled === 'boolean' && Array.isArray(saved.events)) {
            enabled = saved.enabled;
            const before = JSON.stringify(saved.events);
            const seen = new Set();
            events = saved.events.map(clean).filter(Boolean).slice(-COUNT).concat(events).slice(-COUNT)
                .map((event) => identify(event, seen));
            bound();
            if (saved.schemaVersion !== 2 || JSON.stringify(events) !== before) dirty = true;
        }
        loaded = true;
        if (dirty) schedule();
        notify();
    });
    function schedule() {
        dirty = true;
        if (!loaded || timer || saving) return;
        timer = setTimeout(() => { timer = null; persist(); }, 100);
        if (timer.unref) timer.unref();
    }
    function persist() {
        if (!loaded || saving || !dirty) return;
        saving = true; dirty = false;
        bound();
        const body = JSON.stringify({ schemaVersion: 2, enabled, events }) + '\n';
        fs.writeFile(file + '.new', body, { mode: 0o600 }, (error) => {
            if (error) return done(error);
            fs.rename(file + '.new', file, done);
        });
        function done(error) {
            saving = false; failure = !!error;
            if (dirty) schedule();
            notify();
        }
    }
    function record(code, context) {
        if (!loaded) { ready.then(() => record(code, context)); return; }
        if (!enabled || CODES.indexOf(code) < 0) return;
        const elapsed = process.hrtime(origin);
        const row = clean(Object.assign({}, context, { id: null, appVersion: isVersion(version) ? version : 'unknown', code, time: new Date().toISOString(),
            elapsedMs: elapsed[0] * 1000 + Math.floor(elapsed[1] / 1e6) }));
        if (!row) return;
        identify(row, new Set(events.map((event) => event.id).filter(Boolean)));
        events.push(row); bound();
        schedule(); notify();
    }
    function snapshot() { return { version, events: events.map((event) => Object.assign({}, event)) }; }
    function flush() {
        return ready.then(() => new Promise((resolve) => {
            if (timer) { clearTimeout(timer); timer = null; }
            persist();
            const until = Date.now() + 2000;
            const check = () => {
                if ((!saving && !dirty) || Date.now() >= until) return resolve(!failure && !saving && !dirty);
                setTimeout(check, 20);
            };
            check();
        }));
    }
    function camera(client) {
        const wrapper = { configuration: () => client.configuration() };
        const methods = { probeIdentity: 'identity', listRecordings: 'recordings', streamDetails: 'stream', probeStreamFormat: 'format', switchView: 'view' };
        Object.keys(methods).forEach((method) => {
            wrapper[method] = (...args) => {
                const request = client[method](...args);
                return { cancel: request.cancel, result: request.result.catch((error) => {
                    if (error.code !== 'cancelled') record('camera_error', { operation: methods[method], errorCode: error.code || 'unknown',
                        errno: error.networkCode, httpStatus: error.httpStatus });
                    throw error;
                }) };
            };
        });
        return wrapper;
    }
    return { ready, record, camera, snapshot, flush, events: () => snapshot().events,
        identityAvailable: () => !identityFailure && events.every((event) => isId(event.id)),
        enabled: () => enabled, storageFailed: () => failure,
        onChange: (fn) => listeners.push(fn),
        toggle() {
            if (enabled) { record('logging_disabled'); enabled = false; }
            else { enabled = true; record('logging_enabled'); }
            schedule(); notify();
        },
        clear() { events = []; schedule(); notify(); },
    };
}
function usbRequest(message, connect = () => net.createConnection('/run/fitviewer-logs.sock')) {
    const socket = connect();
    let finish, done = false, buffer = '';
    const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(), 10000);
        finish = (value) => {
            if (done) return;
            done = true; clearTimeout(timer); socket.destroy();
            if (value && typeof value.code === 'string') resolve(value);
            else reject(new Error('USB log helper unavailable'));
        };
        socket.on('connect', () => socket.write(JSON.stringify(message) + '\n'));
        socket.on('error', () => finish()); socket.on('close', () => finish());
        socket.on('data', (chunk) => {
            buffer += chunk.toString('ascii');
            if (buffer.length > 4096) return finish();
            const end = buffer.indexOf('\n');
            if (end < 0) return;
            try { finish(JSON.parse(buffer.slice(0, end))); } catch (error) { finish(); }
        });
    });
    return { result, cancel: () => finish() };
}
function startLogSettings(ctx, log, send = usbRequest, reporting = null) {
    let displayed = [];
    let page = 0, all = false, exporting = false, scanning = false, drives = [], closed = false;
    const text = (id, value) => ctx.ui.text(id, value, 0, 'Text', { literal: true });
    const status = (value) => text('LOG_STATUS', value);
    const foreground = (screen) => !closed && ctx.ui.isVisible(screen) && ctx.ui.hasFocus(screen);
    const errors = () => log.events().filter((event) => all || event.level === 'error').reverse();
    function render() {
        text('LOG_TOGGLE', 'Error logging: ' + (log.enabled() ? 'On' : 'Off'));
        text('LOG_FILTER', all ? 'Show errors only' : 'Show all events');
        const rows = errors(), total = Math.max(1, Math.ceil(rows.length / 5));
        page = Math.max(0, Math.min(page, total - 1));
        displayed = rows.slice(page * 5, page * 5 + 5);
        for (let i = 0; i < 5; i++) {
            const row = displayed[i];
            ctx.ui.enabled('LOG_ROW_' + i, !!reporting && !!row && row.level === 'error');
            text('LOG_ROW_' + i, row ? row.time.slice(5, 19).replace('T', ' ') + ' UTC  ' + row.code.replace(/_/g, ' ') +
                (row.mode ? ' [' + row.mode + ']' : '') + (row.reason ? ' — ' + row.reason.replace(/_/g, ' ') : '') +
                (row.errorCode ? ' — ' + row.errorCode : '') + (row.errno ? ' ' + row.errno : '') +
                (row.httpStatus ? ' HTTP ' + row.httpStatus : '') + (row.stage ? ' ' + row.stage : '') +
                (mediaGuard(row) ? '/' + mediaGuard(row)[0].replace(/_/g, ' ') : row.detail ? '/' + row.detail.replace(/_/g, ' ') : '') + (row.codec && row.codec !== 'unknown' ? ' ' + row.codec : '') +
                (row.width && row.height ? ' ' + row.width + 'x' + row.height : '') +
                (row.exception ? ' ' + row.exception : '') + (row.step ? ' at ' + row.step.replace(/_/g, ' ') : '') + (row.workerSignal ? ' signal ' + row.workerSignal : '') +
                (Number.isInteger(row.workerExit) ? ' exit ' + row.workerExit : '') : '');
        }
        text('LOG_PAGE', rows.length ? 'Page ' + (page + 1) + ' of ' + total + ' · ' + rows.length + (all ? ' events' : ' errors') : 'No errors recorded.');
        ctx.ui.enabled('LOG_PREV', page > 0); ctx.ui.enabled('LOG_NEXT', page + 1 < total);
        if (log.storageFailed()) status('Log storage could not be updated. Recent events are available for this session.');
    }
    function bind(id, screen, action) { ctx.ui.onClick(id, () => { if (foreground(screen)) return action(); }); }
    ctx.ui.onClick('OPEN_LOGS', () => { render(); ctx.ui.open('LOGS'); });
    bind('LOG_TOGGLE', 'LOGS', () => { log.toggle(); status(log.enabled() ? 'Error logging enabled.' : 'Error logging disabled. Existing logs are kept.'); });
    bind('LOG_VIEW', 'LOGS', () => { page = 0; render(); ctx.ui.open('LOG_VIEWER'); });
    bind('LOG_CLEAR', 'LOGS', () => { log.clear(); render(); status('Stored diagnostic events cleared.'); });
    for (let i = 0; i < 5; i++) bind('LOG_ROW_' + i, 'LOG_VIEWER', () => { const selected = displayed[i]; if (reporting && selected && selected.level === 'error') return reporting.select(Object.assign({}, selected)); });
    bind('LOG_FILTER', 'LOG_VIEWER', () => { all = !all; page = 0; render(); });
    bind('LOG_PREV', 'LOG_VIEWER', () => { page--; render(); });
    bind('LOG_NEXT', 'LOG_VIEWER', () => { page++; render(); });
    async function scan() {
        if (scanning || exporting || closed) return;
        scanning = true; drives = [];
        for (let i = 0; i < 4; i++) ctx.ui.visible('LOG_USB_' + i, false);
        text('LOG_USB_STATUS', 'Checking connected USB drives…');
        try {
            const result = await send({ op: 'status' }).result;
            if (closed) return;
            drives = result.code === 'ok' && Array.isArray(result.drives) ? result.drives.slice(0, 4).filter((d) =>
                typeof d.id === 'string' && /^usb-[a-f0-9]{16}$/.test(d.id) && typeof d.label === 'string' && /^[ -~]{1,40}$/.test(d.label)) : [];
            drives.forEach((drive, i) => { text('LOG_USB_' + i, 'Copy logs to ' + drive.label); ctx.ui.visible('LOG_USB_' + i, true); });
            const empty = { readonly: 'The connected USB drive is mounted read-only.',
                unsupported: 'USB mount found, but its backing device could not be verified.',
                not_mounted: 'No mounted USB drive found. Connect one and select Refresh.' };
            text('LOG_USB_STATUS', drives.length ? 'Select a drive to copy logs. Read-only USB drives will be made writable if possible.' :
                result.code !== 'ok' ? 'USB log helper could not inspect drives. Check the helper update.' :
                empty[result.reason] || 'No writable USB drive found. Connect one and select Refresh.');
        } catch (error) { if (!closed) text('LOG_USB_STATUS', 'USB log helper unavailable. Check the Fit Viewer helper update.'); }
        finally { scanning = false; }
    }
    bind('LOG_EXPORT', 'LOGS', () => { ctx.ui.open('LOG_USB'); return scan(); });
    bind('LOG_USB_REFRESH', 'LOG_USB', scan);
    const messages = { no_usb: 'The USB drive is no longer connected. Refresh and try again.', readonly: 'The USB drive is still read-only. It could not be made writable.',
        full: 'Not enough free space on the USB drive.', quota: 'The FitViewer-logs folder is full. Remove old log copies on your computer.',
        denied: 'The USB drive is not writable by the log helper.', invalid: 'The diagnostic report could not be exported.', io: 'USB copy failed. Check the drive and retry.' };
    for (let i = 0; i < 4; i++) bind('LOG_USB_' + i, 'LOG_USB', async () => {
        if (exporting || scanning || !drives[i]) return;
        exporting = true; log.record('export_started'); text('LOG_USB_STATUS', 'Preparing USB drive and copying diagnostic log…');
        try {
            const result = await send(Object.assign({ op: 'export', drive: drives[i].id }, log.snapshot())).result;
            if (result.code === 'saved' && typeof result.file === 'string' && /^fitviewer-log-[0-9TZ-]+-[a-f0-9]{8}\.txt$/.test(result.file)) {
                log.record('export_done');
                if (!closed) text('LOG_USB_STATUS', 'Saved: FitViewer-logs/' + result.file);
            } else {
                log.record('export_error');
                if (!closed) text('LOG_USB_STATUS', messages[result.code] || messages.io);
            }
        } catch (error) { log.record('export_error'); if (!closed) text('LOG_USB_STATUS', 'USB copy was not confirmed. Check the drive before retrying.'); }
        finally { exporting = false; }
    });
    log.onChange(() => { if (!closed && (ctx.ui.isVisible('LOGS') || ctx.ui.isVisible('LOG_VIEWER'))) render(); });
    log.ready.then(() => { if (!closed) render(); });
    ctx.app.on('shutdown', () => { closed = true; log.record('app_shutdown'); log.flush(); });
}
module.exports = { diagnostics, clean, mediaFields, startLogSettings, usbRequest, LIMIT, COUNT };
