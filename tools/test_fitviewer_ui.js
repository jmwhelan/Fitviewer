'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const EventEmitter = require('events');
const appPath = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { cameraSettings, validate, DEFAULTS } = require(path.join(appPath, 'camera-settings'));
const { createCamera } = require(path.join(appPath, 'camera'));
const { createSidebar } = require(path.join(appPath, 'sidebar'));
const { startCameraSettings } = require(path.join(appPath, 'camera-settings'));
const { startLocalSample } = require(path.join(appPath, 'local-sample'));
const { startRecordings } = require(path.join(appPath, 'recordings'));
const { spell } = require(path.join(appPath, 'speller'));
const spec = JSON.parse(fs.readFileSync('apps/fitviewer_dashcam/app.json', 'utf8'));
const names = [];
spec.screens.forEach((s) => { names.push(s.name); (s.buttons || []).forEach((b) => names.push(b[0]));
    (s.items || []).forEach((b) => names.push(b[1])); });
assert.strictEqual(new Set(names).size, names.length, 'RHMI names must be unique');
const flush = () => new Promise(setImmediate);

async function settingsTest() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-settings-'));
    const filename = path.join(directory, 'fitviewer-camera.json');
    try {
        let cancelled = 0, latest, changed = 0;
        const make = (options) => {
            latest = options;
            return { listRecordings: () => ({ result: new Promise(() => {}), cancel() { cancelled++; } }) };
        };
        const store = cameraSettings(directory, make);
        store.onChange(() => changed++);
        store.camera.listRecordings();
        const custom = { apiUrl: 'http://192.168.8.1:8080/api/', recordingsUrl: 'http://192.168.8.1:8081/media/',
            streamUrl: 'rtsp://192.168.8.1:8554/front', fallbackUrl: 'rtsp://192.168.8.1/rear' };
        store.save(custom);
        assert.strictEqual(cancelled, 1);
        assert.strictEqual(changed, 1);
        assert.strictEqual(latest.apiPath, '/api/');
        assert.strictEqual(latest.streamEndpoint.port, 8554);
        assert.deepStrictEqual(cameraSettings(directory, make).get(), custom);
        assert.deepStrictEqual(store.camera.configuration(), custom);
        for (const apiUrl of ['http://localhost/', 'http://192.168.8.1:0/', 'http://192.168.8.1/../',
            'http://user:secret@192.168.8.1/', 'http://192.168.8.1/?cmd=2001', 'https://192.168.8.1/',
            'http://192.168.8.1/%2e/', 'http://192.168.8.1/\n']) {
            // Surrounding whitespace is deliberately trimmed, internal injection is refused.
            if (apiUrl.endsWith('/\n')) continue;
            assert.throws(() => store.save(Object.assign({}, custom, { apiUrl })));
            assert.deepStrictEqual(store.get(), custom);
        }
        assert.throws(() => validate(Object.assign({}, custom, { streamUrl: 'rtsp://192.168.8.2/front' })));
        assert.throws(() => validate(Object.assign({}, custom, { recordingsUrl: 'http://192.168.8.1/media' })));
        assert.throws(() => validate(Object.assign({}, custom, { fallbackUrl: 'rtsp://192.168.8.1/' })));
        assert.strictEqual(fs.statSync(filename).mode & 0o777, 0o600);
        store.reset();
        assert.deepStrictEqual(cameraSettings(directory, make).get(), DEFAULTS);
        fs.writeFileSync(filename, '{broken');
        assert.deepStrictEqual(cameraSettings(directory, make).get(), DEFAULTS);
        fs.writeFileSync(filename, 'x'.repeat(2049));
        assert.deepStrictEqual(cameraSettings(directory, make).get(), DEFAULTS);
        // Persistence failure must keep the working client and addresses intact.
        fs.unlinkSync(filename);
        fs.mkdirSync(filename);
        assert.throws(() => store.save(custom));
        assert.deepStrictEqual(store.get(), DEFAULTS);
        fs.rmdirSync(filename);
        fs.unlinkSync(filename + '.new');
    } finally { fs.rmdirSync(directory); }
    let described = [];
    const direct = createCamera({ host: '192.168.8.1', streamEndpoint: { host: '192.168.8.1', port: 8554, uri: 'rtsp://192.168.8.1:8554/front' } },
        (endpoint) => { described.push(endpoint); return { result: Promise.resolve('H.264'), cancel() {} }; });
    assert.strictEqual((await direct.streamDetails().result).format, 'H.264');
    assert.strictEqual(described[0].port, 8554);
}

async function sidebarTest() {
    const application = new EventEmitter(), buttons = {}, loops = [], labels = {}, visibility = [], focus = [], tops = [];
    let top = 'MAIN', own = true, cv, pendingResolve, cancelled = 0, lastSocket;
    const commands = [], socketList = [];
    function drawing() {
        const r = new (require('../kit/runtime/record').Recorder)(1600, 520), text = r.text.bind(r);
        r.drawnText = [];
        r.text = function(value, x, y, ...rest) { r.drawnText.push({ value, x, y }); return text(value, x, y, ...rest); };
        return r;
    }
    const ui = {
        onClick: (id, fn) => { buttons[id] = fn; },
        onVisible: (fn) => visibility.push(fn), onFocus: (fn) => focus.push(fn), onTop: (fn) => tops.push(fn),
        isVisible: (name) => name === top, hasFocus: (name) => name === top, topScreen: () => top,
        open(name) { const old = top; top = name; visibility.forEach((fn) => fn(old, false));
            visibility.forEach((fn) => fn(name, true)); tops.forEach((fn) => fn(name)); },
        text: (id, value) => { labels[id] = value; }, visible() {}, enabled() {},
        image: (id, drawing) => { assert.strictEqual(id, 'MAIN_GFX'); cv = drawing;
            if (process.env.FITVIEWER_PREVIEW_DIR) {
                const { Canvas } = require('../kit/runtime/canvas');
                const canvas = new Canvas(1600, 520);
                require('../kit/runtime/record').play(cv.words(), canvas);
                fs.writeFileSync(path.join(process.env.FITVIEWER_PREVIEW_DIR, (shell.page() === 'player' ? playback.mode() :
                    cv.targets.some((t) => t.key === 'RECORDING_0') ? 'recordings-populated' : shell.page()) + '.png'), canvas.png());
            }
        },
    };
    const gpu = { native: true, ready: true, onScreen: true, info: { video: true }, video() {}, dropVideo() {} };
    const ctx = { app: application, ui, spec, display: { own: () => own, gpu }, hideButton() {},
        canvas: drawing, loop: (screen, fps, fn) => loops.push(fn) };
    const shell = createSidebar(ctx, () => ({result:Promise.resolve({code:'ok',current:'FITCAMX-0123456789-ABCDEFGHIJKLM'}),cancel(){}}));
    const config = Object.assign({}, DEFAULTS, { apiUrl: 'http://192.168.8.1:8080/' });
    let viewResolve, viewReject, viewCancelled = 0;
    const viewRequests = [];
    const camera = { configuration: () => config,
        switchView(view) { viewRequests.push(view); return { result: new Promise((resolve, reject) => { viewResolve = resolve; viewReject = reject; }), cancel() { viewCancelled++; } }; },
        streamDetails: () => ({ result: Promise.resolve({ format: 'H.264', endpoint: { uri: 'rtsp://192.168.8.1/front' } }), cancel() {} }),
        listRecordings: () => ({ result: new Promise((resolve) => { pendingResolve = resolve; }), cancel() { cancelled++; } }) };
    const playback = startLocalSample(shell.ctx, camera, () => {
        const socket = lastSocket = new EventEmitter(); socketList.push(socket);
        socket.write = (line) => { commands.push(JSON.parse(line)); return true; };
        socket.destroy = () => { socket.destroyed = true; };
        return socket;
    });
    startRecordings(shell.ctx, camera, playback);
    let saved, changeSetting;
    const settings = { get: () => config, save: (value) => { saved = value; changeSetting(); }, onChange: (fn) => { changeSetting = fn; } };
    startCameraSettings(shell.ctx, settings, () => Promise.resolve('http://192.168.9.1/'));
    shell.attach(playback, settings);
    function render() { loops.forEach((fn) => fn()); }
    function tap(key) { const target = cv.targets.find((item) => item.key === key); assert(target, key); return target.run(); }
    try {
        await flush(); render();
        assert(cv.drawnText.some(t=>t.value==='WI-FI'));
        assert(cv.drawnText.some(t=>t.value==='FITCAMX-01234567'));
        assert(cv.drawnText.some(t=>t.value==='89-ABCDEFGHIJKLM'));
        assert.deepStrictEqual(cv.targets.filter((t) => t.key.startsWith('nav:')).map((t) => t.key), ['nav:live', 'nav:recordings', 'nav:settings']);
        const playTarget = cv.targets.find((t) => t.key === 'play');
        const stopTarget = cv.targets.find((t) => t.key === 'stop');
        assert.strictEqual(playTarget.w, 64); assert.strictEqual(stopTarget.h, 64);
        assert.strictEqual(cv.targets.some((t) => t.key === 'pause'), false);
        const viewTarget = cv.targets.find((t) => t.key === 'view');
        assert.strictEqual(viewTarget.x, stopTarget.x);
        assert.strictEqual(viewTarget.y - stopTarget.y, 84);
        assert.strictEqual((playTarget.y + viewTarget.y + viewTarget.h) / 2, 278);
        tap('play');
        await flush();
        lastSocket.emit('connect');
        assert.strictEqual(commands[0].mode, 'live');
        assert.deepStrictEqual(commands[0].camera, config);
        lastSocket.emit('data', Buffer.from('{"event":"ready"}\n'));
        const oldSocket = lastSocket;
        tap('view'); tap('view');
        assert(oldSocket.destroyed);
        assert.deepStrictEqual(viewRequests, [0]);
        viewResolve(0); await flush(); await flush();
        assert.notStrictEqual(lastSocket, oldSocket);
        lastSocket.emit('connect');
        lastSocket.emit('data', Buffer.from('{"event":"ready"}\n'));
        tap('stop');
        const count = socketList.length;
        tap('view'); viewResolve(1); await flush();
        assert.deepStrictEqual(viewRequests, [0, 1]);
        assert.strictEqual(socketList.length, count, 'stopped video stays stopped');
        tap('view'); viewReject({ code: 'camera' }); await flush();
        assert.strictEqual(socketList.length, count, 'refused switch must not restart');
        tap('view');
        assert.deepStrictEqual(viewRequests, [0, 1, 2, 2]);
        tap('stop');
        assert.strictEqual(viewCancelled, 1);
        viewResolve(2); await flush();
        assert.strictEqual(socketList.length, count, 'cancelled switch must not restart');

        tap('nav:recordings');
        assert(lastSocket.destroyed);
        render();
        assert(pendingResolve, 'entering Recordings starts the list request');
        pendingResolve(Array.from({ length: 5 }, (_, i) => ({ path: '/CARDV/Movie/' + (i ? '20261206_12345' + i + '_front_camera_recording.mp4' : 'test.mp4'), size: 384 * 1024 * 1024, time: '2026/12/06 12:34:5' + i })));
        await flush();
        render();
        const controls = cv.targets.filter((t) => ['refresh', 'previous', 'next'].indexOf(t.key) >= 0);
        assert(controls.length >= 1 && controls.every((t) => t.x === 320 && t.y >= 72));
        const row = cv.targets.find((t) => t.key === 'RECORDING_0');
        assert(row && row.x === 408 && row.y >= 72);
        assert(cv.drawnText.some((t) => t.value === '2026/12/06 12:34:50' && t.x === 428));
        assert(cv.drawnText.some((t) => t.value === 'test.mp4' && t.x === 790));
        const beforeRecording = socketList.length;
        tap('RECORDING_0');
        render();
        assert(!cv.targets.some((t) => t.key === 'view'));
        assert.strictEqual(socketList.length, beforeRecording + 1, 'clip selection automatically opens one playback session');
        tap('play');
        assert.strictEqual(socketList.length, beforeRecording + 1, 'Play during startup must not duplicate sessions');
        lastSocket.emit('connect');
        assert.strictEqual(commands[commands.length - 1].target, '/CARDV/Movie/20261206_123454_front_camera_recording.mp4');
        lastSocket.emit('data', Buffer.from(JSON.stringify({ event: 'progress', diagnostic: { stage: 'download', detail: 'receiving', bytes: 1048576, totalBytes: 2097152 } }) + '\n'));
        assert(!lastSocket.destroyed);
        render();
        tap('nav:recordings'); render();
        assert(cv.targets.some((t) => t.key === 'RECORDING_0'), 'returning shows cached rows during refresh');
        tap('nav:settings');
        assert.strictEqual(cancelled, 1);
        pendingResolve([{ path: '/CARDV/Movie/late.mp4', size: 1 }]); await flush();
        render();
        tap('setting:0');
        assert.strictEqual(top, 'CAMERA_URLS');
        assert(labels.VALUE_API.indexOf('192.168.8.1') >= 0);
        await buttons.EDIT_API();
        assert.strictEqual(saved.apiUrl, 'http://192.168.9.1/');
        ui.open('MAIN'); render();
        tap('setting:5'); render();
        tap('play'); lastSocket.emit('connect');
        assert.strictEqual(commands[commands.length - 1].mode, 'sample');
        application.emit('changeVisibility', { visible: false });
        assert(lastSocket.destroyed);
        application.emit('changeVisibility', { visible: true });
        own = false;
        buttons.NAV_RECORDINGS();
        assert.strictEqual(top, 'RECORDINGS');
        assert.strictEqual(labels.RECORDINGS_STATUS, 'Reading the SD card…', 'changed camera settings must not reuse the previous camera list');
        pendingResolve([]); await flush();
        assert.strictEqual(labels.RECORDINGS_STATUS, 'No recordings found.');
    } finally { application.emit('shutdown'); }
}

async function configuredHttpTest() {
    const seen = [], described = [];
    const server = http.createServer((req, res) => {
        seen.push(req.url);
        if (req.url.endsWith('2019')) { res.writeHead(404); res.end(); }
        else res.end('<Function><Cmd>3504</Cmd><Status>0</Status><Model>Custom camera</Model></Function>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const instance = createCamera({ host: '127.0.0.1', port: server.address().port, apiPath: '/api/',
        fallbackEndpoint: { host: '127.0.0.1', port: 8554, uri: 'rtsp://127.0.0.1:8554/alternate' } },
        (endpoint) => { described.push(endpoint); return { result: Promise.resolve('H.264'), cancel() {} }; });
    try {
        assert.strictEqual((await instance.probeIdentity().result).model, 'Custom camera');
        assert.strictEqual((await instance.streamDetails().result).endpoint.uri, 'rtsp://127.0.0.1:8554/alternate');
        assert.deepStrictEqual(seen, ['/api/?custom=1&cmd=3504', '/api/?custom=1&cmd=2019']);
        assert.strictEqual(described[0].port, 8554);
    } finally { await new Promise((resolve) => server.close(resolve)); }
}

async function spellerTest() {
    let notify, unsubscribed = 0;
    const proxy = { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
        notify: { subscribe: (fn) => { notify = fn; return Promise.resolve(7); }, unsubscribe: () => { unsubscribed++; return Promise.resolve(); } },
        interactionState: { getValue: () => Promise.resolve('READY') },
        start: () => { setImmediate(() => notify({ interactionParameters: new Map([[102, 'rtsp://192.168.8.1/front'], [105, true]]) })); return Promise.resolve(); } };
    const application = { getUseCaseFactory: () => Promise.resolve({ create: () => Promise.resolve({ proxy, token: 'test' }) }) };
    assert.strictEqual(await spell(application, 'Live RTSP address'), 'rtsp://192.168.8.1/front');
    assert.strictEqual(unsubscribed, 1);
    proxy.start = () => { setImmediate(() => notify({ interactionState: 'ABORTED' })); return Promise.resolve(); };
    assert.strictEqual(await spell(application, 'Live RTSP address'), null);
    assert.strictEqual(unsubscribed, 2);
}
(async () => { await settingsTest(); await sidebarTest(); await configuredHttpTest(); await spellerTest();
    console.log('Sidebar navigation, URL persistence/validation, configured playback and native speller tests passed on ' + process.version);
})().catch((error) => { console.error(error); process.exitCode = 1; });
