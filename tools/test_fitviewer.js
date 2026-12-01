'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');
const app = path.resolve(process.argv[2] || path.join(__dirname, '../apps/fitviewer_dashcam'));
const { createCamera, describeFailure } = require(path.join(app, 'camera'));
const { parseIdentity, parseRecordings, parseStreamEndpoint } = require(path.join(app, 'camera-xml'));
const { start } = require(path.join(app, 'connection-screen'));
const { startVehicleSignals } = require(path.join(app, 'vehicle-signals'));
const { watchPark } = require(path.join(app, 'park-monitor'));
const { startLocalSample } = require(path.join(app, 'local-sample'));
const { startPassengerViewing } = require(path.join(app, 'passenger-viewing'));
const { startCameraChecks } = require(path.join(app, 'camera-checks'));
const { startRecordings } = require(path.join(app, 'recordings'));
const { startWifiScreen } = require(path.join(app, 'wifi-screen'));

// Synthetic fixtures use the reply shapes documented by the pinned references.
const identity = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Function><Cmd>3504</Cmd><Status>0</Status><Model>Test Cam</Model><Firmware>V1</Firmware></Function>';
const acknowledgement = '<Function><Cmd>3504</Cmd><Status>0</Status><String>opaque</String></Function>';
const rejectedIdentity = '<Function><Cmd>3504</Cmd><Status>-21</Status></Function>';
const alternateIdentity = '<Function><Cmd>3012</Cmd><Status>0</Status><String>Test Model</String></Function>';
const record = (file, size) => '<ALLFile><File><FPATH>' + file +
    '</FPATH><SIZE>' + (size || 9000) + '</SIZE><TIME>2026/01/01 12:00:00</TIME><ATTR>32</ATTR></File></ALLFile>';
const normalFile = 'A:\\CARDV\\Movie\\TEST &amp; 1.TS';
const emergencyFile = 'A:\\CARDV\\EMR\\TEST-2.TS';
const listing = '<LIST>' + record(normalFile) + record(emergencyFile) + '</LIST>';
const bytes = (value) => Buffer.from(value, 'utf8');
const code = (expected) => (error) => error.code === expected;
const endpoint = (uri) => '<Function><Cmd>2019</Cmd><Status>0</Status><MovieLiveViewLink>' + uri + '</MovieLiveViewLink></Function>';

function protocolTests() {
    assert.deepStrictEqual(parseIdentity(bytes(identity)), { model: 'Test Cam', firmware: 'V1' });
    assert.deepStrictEqual(parseIdentity(bytes(acknowledgement)), { model: null, firmware: null });
    assert.deepStrictEqual(parseIdentity(bytes(alternateIdentity), 3012), { model: 'Test Model', firmware: null });
    assert.throws(() => parseIdentity(bytes(alternateIdentity)), code('xml'));
    const uri = 'rtsp://127.0.0.1/xxx.mov';
    assert.deepStrictEqual(parseStreamEndpoint(bytes(endpoint(uri)), '127.0.0.1'), { host: '127.0.0.1', port: 554, uri });
    assert.throws(() => parseStreamEndpoint(bytes(endpoint('')), '127.0.0.1'), code('noEndpoint'));
    for (const unsafe of ['rtsp://127.0.0.2/xxx.mov', 'rtsp://user@127.0.0.1/xxx.mov', 'rtsp://127.0.0.1:65536/xxx.mov',
        'rtsp://127.0.0.1/../xxx.mov', 'rtsp://127.0.0.1/x\r\ny', 'rtsp://127.0.0.1/%2e/xxx.mov']) {
        assert.throws(() => parseStreamEndpoint(bytes(endpoint(unsafe)), '127.0.0.1'), code('endpoint'));
    }
    assert.deepStrictEqual(parseRecordings(bytes(listing)), [
        { path: '/CARDV/Movie/TEST%20%26%201.TS', size: 9000, time: '2026/01/01 12:00:00', attributes: 32 },
        { path: '/CARDV/EMR/TEST-2.TS', size: 9000, time: '2026/01/01 12:00:00', attributes: 32 },
    ]);
    assert.deepStrictEqual(parseRecordings(bytes('<LIST><ALLFile/></LIST>')), []);
    assert.strictEqual(parseRecordings(bytes('<LIST>' + record(normalFile).repeat(1024) + '</LIST>')).length, 1024);

    const wrongIdentity = [
        identity.slice(0, -8), '<html/>', '<Function/>', '<Function></Function><Extra/>',
        '<!DOCTYPE Function SYSTEM "file:///fixture"><Function/>',
        '<!DOCTYPE Function [<!ENTITY key "test">]><Function/>',
        identity.replace('Test Cam', '&unrecognized;'), identity.replace('3504', '3015'),
        identity.replace('Test Cam', '\u0000'), identity.replace('<Cmd>3504</Cmd>', '<Cmd>3504</Cmd><Cmd>3504</Cmd>'),
    ];
    for (const wrong of wrongIdentity) assert.throws(() => parseIdentity(bytes(wrong)), code('xml'));
    assert.throws(() => parseIdentity(Buffer.concat([bytes('<Function>'), Buffer.from([0xc0, 0xaf]), bytes('</Function>')])), code('xml'));
    assert.throws(() => parseIdentity(bytes(identity.replace('<Status>0', '<Status>-13'))), code('camera'));
    assert.throws(() => parseRecordings(bytes('<Function><Cmd>3015</Cmd><Status>-13</Status></Function>')), code('camera'));
    assert.throws(() => parseRecordings(bytes('<LIST><SSID>unrelated</SSID></LIST>')), code('xml'));
    assert.throws(() => parseRecordings(bytes('<LIST><ALLFile><File></LIST>')), code('xml'));
    assert.throws(() => parseRecordings(bytes('<LIST>'.repeat(17) + '</LIST>'.repeat(17))), code('xml'));
    assert.throws(() => parseRecordings(bytes('<LIST>' + record(normalFile, '9007199254740992') + '</LIST>')), code('xml'));
    for (const unsafe of ['http://example.test/card.ts', 'A:/CARDV/Movie/../x.ts', 'A:/CARDV/Movie/%2e%2e/x.ts',
        'A:/CARDV//x.ts', 'A:/Elsewhere/Movie/x.ts', 'A:/CARDV/Movie/foo./x.ts', 'A:/CARDV/Movie/ x.ts',
        'A:/CARDV/Movie/x.ts?new=1', 'A://server/CARDV/Movie/x.ts']) {
        assert.throws(() => parseRecordings(bytes('<LIST>' + record(unsafe) + '</LIST>')), code('path'));
    }
}

async function rejects(promise, expected, networkCode) {
    try { await promise; }
    catch (error) {
        assert.strictEqual(error.code, expected);
        assert.strictEqual(error.networkCode, networkCode);
        return error;
    }
    assert.fail('Expected ' + expected);
}

async function transportTests() {
    let handle;
    const seen = [];
    const sockets = new Set();
    const server = http.createServer((req, res) => {
        seen.push([req.method, req.url]);
        handle(req, res);
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const instance = createCamera({ host: '127.0.0.1', port, timeoutMs: 1000 });
    try {
        handle = (req, res) => res.end(req.url.endsWith('3504') ? identity : listing);
        assert.strictEqual((await instance.probeIdentity().result).firmware, 'V1');
        assert.strictEqual((await instance.listRecordings().result).length, 2);
        assert.deepStrictEqual(seen, [
            ['GET', '/?custom=1&cmd=3504'],
            ['GET', '/?custom=1&cmd=3015'],
        ]);

        handle = (req, res) => res.end(req.url.endsWith('3504') ? rejectedIdentity : alternateIdentity);
        assert.deepStrictEqual(await instance.probeIdentity().result, { model: 'Test Model', firmware: null });
        assert.deepStrictEqual(seen.slice(-2), [['GET', '/?custom=1&cmd=3504'], ['GET', '/?custom=1&cmd=3012']]);

        handle = (req, res) => res.end(req.url.endsWith('3504') ? rejectedIdentity
            : '<Function><Cmd>3012</Cmd><Status>-21</Status></Function>');
        assert.deepStrictEqual(await instance.probeIdentity().result, { model: null, firmware: null });

        const short = createCamera({ host: '127.0.0.1', port, timeoutMs: 100 });
        handle = (req, res) => { if (req.url.endsWith('3504')) res.end(rejectedIdentity); };
        assert.deepStrictEqual(await short.probeIdentity().result, { model: null, firmware: null });
        assert.strictEqual(seen[seen.length - 1][1], '/?custom=1&cmd=3012');

        let fallbackStarted;
        const waiting = new Promise((resolve) => { fallbackStarted = resolve; });
        handle = (req, res) => {
            if (req.url.endsWith('3504')) res.end(rejectedIdentity);
            else fallbackStarted();
        };
        const fallback = instance.probeIdentity();
        await Promise.race([waiting, fallback.result]);
        fallback.cancel();
        await rejects(fallback.result, 'cancelled');

        const seenBeforeRedirect = seen.length;
        handle = (req, res) => { res.writeHead(302, { Location: 'http://127.0.0.1:' + port + '/redirect' }); res.end(); };
        await rejects(instance.probeIdentity().result, 'http');
        assert.deepStrictEqual(seen.slice(seenBeforeRedirect), [['GET', '/?custom=1&cmd=3504']]);
        handle = (req, res) => { res.writeHead(200, { 'Content-Length': 70000 }); res.flushHeaders(); };
        await rejects(instance.probeIdentity().result, 'size');
        handle = (req, res) => { res.write('x'.repeat(70000)); res.end(); };
        await rejects(instance.probeIdentity().result, 'size');
        handle = (req, res) => res.end(identity.slice(0, -8));
        await rejects(instance.probeIdentity().result, 'xml');
        handle = (req, res) => { res.writeHead(200, { 'Content-Encoding': 'gzip' }); res.end(identity); };
        await rejects(instance.probeIdentity().result, 'http');
        handle = (req, res) => res.destroy();
        await rejects(instance.probeIdentity().result, 'network', 'ECONNRESET');
        handle = () => {};
        await rejects(short.probeIdentity().result, 'timeout');
        const pending = instance.probeIdentity();
        pending.cancel();
        pending.cancel();
        await rejects(pending.result, 'cancelled');
    } finally {
        for (const socket of sockets) socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
    assert.throws(() => createCamera({ host: 'host.test' }), /Invalid camera endpoint/);
}

async function streamFormatTests() {
    const observed = [];
    let reply, rtspConnected;
    const rtspSockets = new Set();
    const rtsp = net.createServer((socket) => {
        rtspSockets.add(socket);
        socket.on('close', () => rtspSockets.delete(socket));
        let received = '';
        socket.on('data', (chunk) => {
            received += chunk;
            if (!received.endsWith('\r\n\r\n')) return;
            observed.push(received);
            if (reply) {
                socket.write(reply.slice(0, 11));
                setImmediate(() => socket.end(reply.slice(11)));
            }
            if (rtspConnected) rtspConnected();
        });
    });
    const httpSeen = [];
    let addressReply, addressStatus = 200;
    const httpServer = http.createServer((req, res) => {
        httpSeen.push(req.url);
        res.statusCode = addressStatus;
        res.end(addressReply || endpoint('rtsp://127.0.0.1:' + rtsp.address().port + '/xxx.mov'));
    });
    const start = (server) => new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    await start(rtsp);
    await start(httpServer);
    const camera = createCamera({ host: '127.0.0.1', port: httpServer.address().port, timeoutMs: 500 });
    const sdp = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H265/90000\r\n' +
        'm=audio 0 RTP/AVP 97\r\na=rtpmap:97 H264/90000\r\n';
    const describeReply = (body) => 'RTSP/1.0 200 OK\r\nCSeq: 1\r\nContent-Type: application/sdp\r\nContent-Length: ' +
        body.length + '\r\n\r\n' + body;
    try {
        reply = describeReply(sdp);
        assert.strictEqual(await camera.probeStreamFormat().result, 'H.265 (HEVC)');
        reply = describeReply(sdp.replace('96 H265', '96 H264'));
        assert.strictEqual(await camera.probeStreamFormat().result, 'H.264');
        reply = describeReply(sdp.replace('96 H265', '98 H265'));
        assert.strictEqual(await camera.probeStreamFormat().result, null);
        reply = describeReply(sdp).replace('CSeq: 1', 'CSeq: 2');
        await rejects(camera.probeStreamFormat().result, 'rtsp');
        reply = describeReply(sdp).slice(0, -4);
        await rejects(camera.probeStreamFormat().result, 'rtsp');
        reply = describeReply(sdp).replace('Length: ' + sdp.length, 'Length: 20000');
        await rejects(camera.probeStreamFormat().result, 'size');
        reply = null;
        const waiting = new Promise((resolve) => { rtspConnected = resolve; });
        const pending = camera.probeStreamFormat();
        await Promise.race([waiting, pending.result]);
        pending.cancel();
        await rejects(pending.result, 'cancelled');
        assert.strictEqual(observed.length, 7);
        assert(observed.every((data) => /^DESCRIBE rtsp:\/\/127\.0\.0\.1:\d+\/xxx\.mov RTSP\/1\.0\r\nCSeq: 1\r\nAccept: application\/sdp\r\n\r\n$/.test(data)));
        assert.deepStrictEqual(httpSeen, Array(7).fill('/?custom=1&cmd=2019'));

        let defaultProbes = 0;
        const fallbackCamera = createCamera({ host: '127.0.0.1', port: httpServer.address().port }, (address, timeout) => {
            defaultProbes++;
            assert.deepStrictEqual(address, { host: '127.0.0.1', port: 554, uri: 'rtsp://127.0.0.1/xxx.mov' });
            // Send real RTSP DESCRIBE traffic to the fixture's unprivileged port.
            const { describe } = require(path.join(app, 'rtsp-description'));
            return describe({ host: address.host, port: rtsp.address().port, uri: address.uri }, timeout);
        });
        reply = describeReply(sdp.replace('96 H265', '96 H264'));
        addressReply = '<Function><Cmd>2019</Cmd><Status>0</Status></Function>';
        assert.strictEqual(await fallbackCamera.probeStreamFormat().result, 'H.264');
        addressReply = addressReply.replace('>0<', '>-21<');
        assert.strictEqual(await fallbackCamera.probeStreamFormat().result, 'H.264');
        addressReply = endpoint('rtsp://127.0.0.2/xxx.mov');
        await rejects(fallbackCamera.probeStreamFormat().result, 'endpoint');
        addressReply = '<not-camera/>';
        assert.strictEqual(await fallbackCamera.probeStreamFormat().result, 'H.264');
        addressStatus = 404;
        assert.strictEqual(await fallbackCamera.probeStreamFormat().result, 'H.264');
        addressStatus = 302;
        const redirect = await rejects(fallbackCamera.probeStreamFormat().result, 'http');
        assert.strictEqual(describeFailure(redirect), 'Camera live address request returned HTTP 302.');
        assert.strictEqual(defaultProbes, 4);

        addressStatus = 200;
        addressReply = '<Function><Cmd>2019</Cmd><Status>-21</Status></Function>';
        reply = 'RTSP/1.0 404 Not Found\r\nCSeq: 1\r\n\r\n';
        const failure = await rejects(fallbackCamera.probeStreamFormat().result, 'rtsp');
        assert.strictEqual(describeFailure(failure), 'Default live stream did not return a usable RTSP description.');
    } finally {
        for (const socket of rtspSockets) socket.destroy();
        await new Promise((resolve) => rtsp.close(resolve));
        await new Promise((resolve) => httpServer.close(resolve));
    }
}

async function cameraChecksTest() {
    let visible = false, evidence = null, changed, stopped = 0, visibility, open;
    const buttons = {}, labels = {};
    const application = new EventEmitter();
    const ui = {
        onClick: (id, fn) => { buttons[id] = fn; },
        onVisible: (fn) => { visibility = fn; },
        onFocus() {}, isVisible: () => visible, hasFocus: () => true,
        text: (id, value) => { labels[id] = value; },
        open: (name) => { open = name; },
    };
    const codec = [];
    let listings = 0;
    const camera = {
        probeStreamFormat() {
            const request = {};
            request.result = new Promise((resolve) => { request.resolve = resolve; });
            request.cancel = () => { request.cancelled = true; };
            codec.push(request);
            return request;
        },
        listRecordings() { listings++; return { result: Promise.resolve([{}]), cancel() {} }; },
    };
    startCameraChecks({ app: application, ui }, camera, (signals, update) => {
        changed = update;
        return { evidence: () => evidence, stop: () => { stopped++; } };
    });
    try {
        buttons.OPEN_CAMERA_CHECKS();
        assert.strictEqual(open, 'CAMERA_CHECKS');
        visible = true;
        visibility(open);
        await buttons.RUN_CAMERA_CHECKS();
        assert.strictEqual(codec.length, 0);
        evidence = {};
        changed();
        const first = buttons.RUN_CAMERA_CHECKS();
        await buttons.RUN_CAMERA_CHECKS();
        assert.strictEqual(codec.length, 1);
        evidence = null;
        changed();
        assert(codec[0].cancelled);
        codec[0].resolve('H.264');
        await first;
        assert.strictEqual(labels.CHECKS_CODEC, '');
        assert.strictEqual(listings, 0);
        evidence = {};
        changed();
        const next = buttons.RUN_CAMERA_CHECKS();
        codec[1].resolve('H.265 (HEVC)');
        await next;
        assert.strictEqual(labels.CHECKS_CODEC, 'Live format: H.265 (HEVC)');
        assert.strictEqual(labels.CHECKS_SD, 'SD recordings: 1');
        visible = false;
        visibility(open);
        assert.strictEqual(stopped, 1);
        assert.strictEqual(labels.CHECKS_SD, '');
    } finally {
        application.emit('shutdown');
    }
}

async function screenTests() {
    const labels = {};
    let click, visibleChange, focusChange;
    let shown = true;
    let focused = true;
    const ui = {
        text: (key, value) => { labels[key] = value; },
        onClick: (key, fn) => { assert.strictEqual(key, 'CHECK_CAMERA'); click = fn; },
        onVisible: (fn) => { visibleChange = fn; },
        onFocus: (fn) => { focusChange = fn; },
        isVisible: () => shown,
        hasFocus: () => focused,
    };
    const requests = [];
    const camera = {
        probeIdentity() {
            const request = { cancelled: false };
            request.result = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; });
            // Allow the synthetic result to arrive late after cancellation.
            request.cancel = () => { request.cancelled = true; };
            requests.push(request);
            return request;
        },
    };
    const application = new EventEmitter();
    start({ app: application, ui }, camera);
    const first = click();
    await click();
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(labels.CAMERA_STATUS, 'Checking camera…');
    requests[0].resolve({ model: 'Test Cam', firmware: 'V1' });
    await first;
    assert.strictEqual(labels.CAMERA_MODEL, 'Model: Test Cam');
    assert.strictEqual(labels.CAMERA_STATUS, 'Camera reachable.');

    const second = click();
    focused = false;
    focusChange('MAIN', false);
    assert(requests[1].cancelled);
    await click();
    requests[1].resolve({ model: 'Stale' });
    await second;
    assert.strictEqual(labels.CAMERA_MODEL, '');
    assert.strictEqual(requests.length, 2);

    focused = true;
    const third = click();
    requests[2].reject({ code: 'timeout' });
    await third;
    assert(/timed out/.test(labels.CAMERA_STATUS));

    const fourth = click();
    requests[3].reject({ code: 'network', networkCode: 'EHOSTUNREACH' });
    await fourth;
    assert.strictEqual(labels.CAMERA_STATUS, 'Camera unreachable (EHOSTUNREACH). Check the camera Wi-Fi.');

    const fifth = click();
    shown = false;
    visibleChange('MAIN', false);
    assert(requests[4].cancelled);
    requests[4].resolve({});
    await fifth;
    await click();
    assert.strictEqual(requests.length, 5);

    shown = true;
    const sixth = click();
    requests[5].resolve({ model: null, firmware: null });
    await sixth;
    assert.strictEqual(labels.CAMERA_STATUS, 'Camera reachable. Model and firmware unavailable.');

    const seventh = click();
    application.emit('shutdown');
    assert(requests[6].cancelled);
    requests[6].resolve({ model: 'Stale' });
    await seventh;
    await click();
    assert.strictEqual(requests.length, 7);
}

async function vehicleSignalsTests() {
    let changeVisibility, changeFocus, open;
    let shown = false, focused = true, time = 1000;
    const screen = 'VEHICLE_SIGNALS';
    const labels = {};
    const subscriptions = [];
    const app = new EventEmitter();
    const ui = {
        text: (key, value) => { labels[key] = value; },
        onClick: (key, handler) => { assert.strictEqual(key, 'OPEN_VEHICLE_SIGNALS'); open = handler; },
        onVisible: (handler) => { changeVisibility = handler; },
        onFocus: (handler) => { changeFocus = handler; },
        isVisible: (name) => shown && name === screen,
        hasFocus: () => focused,
        open: (name) => { assert.strictEqual(name, screen); shown = true; changeVisibility(name, true); },
    };
    const signals = {
        watch(iface, instance, handlers, log, options) {
            assert.strictEqual(instance, '1');
            const sub = { iface, handlers, options, available: true, stops: 0, shutdown() { this.stops++; } };
            subscriptions.push(sub);
            return Promise.resolve(sub);
        },
    };
    const flush = () => new Promise(setImmediate);
    const rendered = () => new Promise((resolve) => setTimeout(resolve, 1100));
    startVehicleSignals({ app, ui, signals }, () => time);
    await flush();
    assert.strictEqual(subscriptions.length, 0);

    open();
    await flush();
    assert.strictEqual(subscriptions.length, 2);
    assert.strictEqual(labels.SELECTOR_STAGE, 'Selector stage: waiting for data');
    const [gear, speed] = subscriptions;
    assert.strictEqual(gear.options, undefined);
    assert.strictEqual(speed.options.pollMs, 2000);
    gear.handlers.statusGearboxDrive({ statusActualStageDrive: 'P', statusActualGearDrive: 'N_OR_P' });
    speed.handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    time += 3000;
    gear.handlers.DataPowerTrain2({ statusGearSelectionDrive: 3 });
    await rendered();
    assert.strictEqual(labels.SELECTOR_STAGE, 'Selector stage: P (3s ago)');
    assert.strictEqual(labels.CURRENT_GEAR, 'Gear: N_OR_P (3s ago)');
    assert.strictEqual(labels.POWERTRAIN_SELECTOR, 'Powertrain selector: 3 (0s ago)');
    assert.strictEqual(labels.VEHICLE_SPEED, 'Speed: 0.00 km/h (3s ago)');

    gear.available = false;
    speed.handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: 65535 });
    await rendered();
    assert.strictEqual(labels.SELECTOR_STAGE, 'Selector stage: provider unavailable');
    assert.strictEqual(labels.POWERTRAIN_SELECTOR, 'Powertrain selector: provider unavailable');
    assert.strictEqual(labels.VEHICLE_SPEED, 'Speed: invalid or missing (0s ago)');

    focused = false;
    changeFocus(screen, false);
    assert.strictEqual(gear.stops, 1);
    assert.strictEqual(speed.stops, 1);
    focused = true;
    changeFocus(screen, true);
    await flush();
    assert.strictEqual(labels.SELECTOR_STAGE, 'Selector stage: waiting for data');
    subscriptions[2].handlers.DataPowerTrain2({ statusGearSelectionDrive: 'P' });
    await rendered();
    assert.strictEqual(labels.SELECTOR_STAGE, 'Selector stage: waiting for data');
    assert.strictEqual(labels.POWERTRAIN_SELECTOR, 'Powertrain selector: P (0s ago)');

    app.emit('shutdown');
    assert.strictEqual(subscriptions[2].stops, 1);
    assert.strictEqual(subscriptions[3].stops, 1);
    open();
    await flush();
    assert.strictEqual(subscriptions.length, 4);
}

async function signalPollingTest() {
    const stagedKit = path.join(app, 'kit/signals.js');
    const filename = fs.existsSync(stagedKit) ? stagedKit : path.join(__dirname, '../kit/runtime/signals.js');
    const module = { exports: {} };
    let poll, pollCleared = false, complete, receive, availability, reads = 0, stops = 0;
    const published = [];
    const available = [];
    const proxy = {
        init: () => Promise.resolve(),
        isAvailable: () => true,
        subscribeToAvailability(fn) { availability = fn; },
        subscribe({ onReceive }) { receive = onReceive; },
        getValue() { reads++; return new Promise((resolve) => { complete = resolve; }); },
        shutdown() { stops++; },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, __dirname: path.dirname(filename), setImmediate,
        setInterval(fn) { poll = fn; return 23; },
        clearInterval(timer) { assert.strictEqual(timer, 23); pollCleared = true; },
        require(name) {
            if (name === 'someip') return { buildProxy: () => Promise.resolve(proxy) };
            if (name === 'fs') return { readFileSync: () => '{"fields":{"speed":{"getter":true}}}' };
            return require(name);
        },
    }, { filename });
    const sub = await module.exports.watch('fixture.Vehicle', '1', { speed: (value) => published.push(value) }, null,
        { pollMs: 2000, onAvailability: (value) => available.push(value) });
    const flush = () => new Promise(setImmediate);
    await flush();
    poll();
    poll();
    await flush();
    assert.strictEqual(reads, 1);
    complete(0);
    await flush();
    assert.deepStrictEqual(published, [0]);
    poll();
    await flush();
    assert.strictEqual(reads, 2);
    availability(false);
    availability(true);
    complete(10);
    await flush();
    assert.deepStrictEqual(available, [true, false, true]);
    assert.deepStrictEqual(published, [0]);
    assert.strictEqual(reads, 3);
    await sub.shutdown();
    await sub.shutdown();
    assert(pollCleared);
    assert.strictEqual(stops, 1);
    complete(10);
    receive(20);
    poll();
    await flush();
    assert.strictEqual(reads, 3);
    assert.deepStrictEqual(published, [0]);
}

async function parkMonitorTest() {
    let now = 1000, stopped = 0;
    const watches = [];
    const signals = {
        watch(iface, instance, handlers, log, options) {
            assert.strictEqual(instance, '1');
            watches.push({ handlers, options });
            options.onAvailability(true);
            return Promise.resolve({ available: true, shutdown() { stopped++; } });
        },
    };
    const monitor = watchPark(signals, () => {}, () => now);
    await new Promise(setImmediate);
    const [gear, speed] = watches;
    const selector = (value) => gear.handlers.DataPowerTrain2({ statusGearSelectionDrive: value });
    const velocity = (value) => speed.handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: value });
    assert.strictEqual(monitor.evidence(), null);
    selector('P');
    velocity(0);
    assert.strictEqual(monitor.evidence(), null);
    now += 500;
    selector('P');
    velocity(0);
    assert.deepStrictEqual(monitor.evidence(), { selector: 'P', selectorMs: now, speed: 0, speedMs: now });
    selector('N');
    assert.strictEqual(monitor.evidence(), null);
    selector('P');
    now += 500;
    selector('P');
    assert(monitor.evidence());
    velocity(1);
    assert.strictEqual(monitor.evidence(), null);
    velocity(0);
    now += 500;
    velocity(0);
    assert(monitor.evidence());
    now += 2501;
    assert.strictEqual(monitor.evidence(), null);
    gear.options.onAvailability(false);
    gear.options.onAvailability(true);
    selector('P');
    velocity(0);
    assert.strictEqual(monitor.evidence(), null);
    monitor.stop();
    assert.strictEqual(monitor.evidence(), null);
    assert.strictEqual(stopped, 2);
}

async function passengerViewingTest() {
    const app = new EventEmitter();
    const rhmi = new EventEmitter();
    const buttons = {};
    let top = 'MAIN', focused = true, label, status;
    const visibility = [], topChanges = [], commands = [], sockets = [];
    function show(name) {
        const old = top;
        top = name;
        if (old) visibility.forEach((fn) => fn(old, false));
        if (name) visibility.forEach((fn) => fn(name, true));
        topChanges.forEach((fn) => fn(name));
    }
    const ui = {
        rhmi,
        onClick: (id, fn) => { buttons[id] = fn; },
        onVisible: (fn) => { visibility.push(fn); },
        onTop: (fn) => { topChanges.push(fn); },
        onFocus() {},
        isVisible: (name) => top === name,
        hasFocus: () => focused,
        topScreen: () => top,
        open: show,
        text: (id, text) => { if (id === 'PASSENGER_STATUS') label = text; },
        visible() {},
        enabled() {},
    };
    const gpu = { native: true, ready: true, onScreen: true, info: { video: true }, dropVideo() {} };
    const ctx = { app, ui, display: { gpu }, loop() {} };
    const passenger = startPassengerViewing(ctx, () => 1000);
    const observe = () => ({ evidence: () => null, stop() {} });
    const playback = startLocalSample(ctx, () => {
        const socket = new EventEmitter();
        socket.write = (line) => { commands.push(JSON.parse(line)); return true; };
        socket.destroy = () => { socket.destroyed = true; };
        sockets.push(socket);
        return socket;
    }, observe, undefined, passenger);
    const file = '/CARDV/Movie/test.mp4';
    const camera = {
        listRecordings: () => ({
            result: Promise.resolve([{ path: file, size: 1000 }]), cancel() {},
        }),
    };
    startRecordings(ctx, camera, playback, observe, passenger);
    passenger.onChange(() => { status = passenger.evidence(); });
    assert.strictEqual(passenger.evidence(), null);
    buttons.PASSENGER_ENABLE();
    assert.strictEqual(passenger.evidence(), null);
    buttons.OPEN_PASSENGER_VIEWING();
    assert.strictEqual(label, 'Off');
    focused = false;
    buttons.PASSENGER_ENABLE();
    assert.strictEqual(passenger.evidence(), null);
    focused = true;
    buttons.PASSENGER_ENABLE();
    assert.strictEqual(label, 'On for this session');
    assert(/^[a-f0-9]{24}$/.test(status.passengerSession));
    assert.strictEqual(status.passengerMs, 1000);
    show(null);
    rhmi.emit('applicationStackChanged', {});
    app.emit('changeVisibility', { visible: false });
    assert.strictEqual(passenger.evidence(), null);
    show('MAIN');
    buttons.OPEN_RECORDINGS();
    assert.deepStrictEqual(passenger.evidence(), status);
    await buttons.RECORDINGS_REFRESH();
    buttons.RECORDING_0();
    assert.strictEqual(top, 'LOCAL_SAMPLE');
    show(null);
    app.emit('changeVisibility', { visible: false });
    show('LOCAL_SAMPLE');
    buttons.SAMPLE_PLAY();
    sockets[0].emit('connect');
    assert.deepStrictEqual(commands[0], Object.assign({ op: 'start', mode: 'recording', target: file }, status));
    app.emit('changeVisibility', { visible: false });
    assert(sockets[0].destroyed);
    assert.strictEqual(passenger.evidence(), null);
    show('MAIN');
    app.emit('entryPointExecute');
    buttons.OPEN_PASSENGER_VIEWING();
    assert.strictEqual(passenger.evidence(), null);
    assert.strictEqual(label, 'Off');
    buttons.PASSENGER_ENABLE();
    app.emit('entryPointExecute');
    assert.strictEqual(passenger.evidence(), null);
    buttons.PASSENGER_ENABLE();
    buttons.PASSENGER_DISABLE();
    assert.strictEqual(status, null);
    buttons.PASSENGER_ENABLE();
    show(null);
    await new Promise((resolve) => setTimeout(resolve, 2050));
    show('PASSENGER_VIEWING');
    assert.strictEqual(label, 'Off');
    buttons.PASSENGER_ENABLE();
    app.emit('shutdown');
    assert.strictEqual(status, null);
}

async function localSampleTest() {
    let shown = true, focused = true, render, attached = 0, dropped = 0, drawn = 0, signalChanged;
    let evidence = null, grant = null, grantChanged;
    const commands = [], buttons = {}, sockets = [], app = new EventEmitter();
    const connect = () => {
        const s = new EventEmitter();
        s.write = (line) => { commands.push(JSON.parse(line)); return true; };
        s.destroy = () => { s.destroyed = true; s.emit('close'); };
        sockets.push(s);
        return s;
    };
    let message, hiddenPause;
    const cv = { clear() { return this; }, text(value) { message = value; }, video() { drawn++; } };
    const gpu = {
        native: true, ready: true, onScreen: true, info: { video: true },
        video(id, p) { assert.strictEqual(p, '/dev/shm/mgu-video-fitviewer-media'); attached++; },
        dropVideo() { dropped++; },
    };
    const ui = {
        onClick: (id, fn) => { buttons[id] = fn; }, onVisible() {}, onFocus() {}, open() {}, image() {},
        isVisible: () => shown, hasFocus: () => focused,
    };
    const camera = {
        streamDetails() {
            return { result: Promise.resolve({ format: 'H.265 (HEVC)' }), cancel() {} };
        },
    };
    startLocalSample({ app, ui, display: { gpu }, canvas: () => cv, loop: (s, fps, fn) => { render = fn; },
        hideButton: (id, hidden) => { if (id === 'SAMPLE_PAUSE') hiddenPause = hidden; } },
        connect, (signals, changed) => {
            signalChanged = changed;
            return { evidence: () => evidence, stop() {} };
        }, camera, {
            evidence: () => grant,
            onChange: (fn) => { grantChanged = fn; },
        });
    try {
        buttons.SAMPLE_PLAY();
        assert.strictEqual(sockets.length, 0);
        evidence = { selector: 'P', selectorMs: 1, speed: 0, speedMs: 1 };
        buttons.SAMPLE_PLAY();
        sockets[0].emit('connect');
        assert.strictEqual(commands[0].op, 'start');
        render();
        assert.strictEqual(drawn, 0);
        sockets[0].emit('data', Buffer.from('{"event":"ready"}\n'));
        render();
        assert.strictEqual(drawn, 1);
        assert.strictEqual(attached, 1);
        buttons.SAMPLE_PAUSE();
        assert.strictEqual(commands[1].op, 'pause');
        sockets[0].emit('data', Buffer.from('{"event":"paused"}\n'));
        buttons.SAMPLE_PAUSE();
        assert.strictEqual(commands[2].op, 'resume');

        evidence = null;
        signalChanged();
        assert(sockets[0].destroyed);
        assert.strictEqual(dropped, 1);
        render();
        assert.strictEqual(drawn, 1);

        evidence = { selector: 'P', selectorMs: 2, speed: 0, speedMs: 2 };
        render();
        assert.strictEqual(sockets.length, 1);
        buttons.SAMPLE_PLAY();
        sockets[1].emit('connect');
        sockets[1].emit('data', Buffer.from('{"event":"ready"}\n'));
        gpu.ready = false;
        render();
        assert(sockets[1].destroyed);

        gpu.ready = true;
        buttons.SAMPLE_PLAY();
        sockets[2].emit('connect');
        sockets[2].emit('data', Buffer.from('{"event":"ready"}\n'));
        focused = false;
        render();
        assert(sockets[2].destroyed);
        shown = false;
        buttons.SAMPLE_PLAY();
        assert.strictEqual(sockets.length, 3);

        shown = focused = true;
        evidence = null;
        grant = { passengerSession: 'a'.repeat(24), passengerMs: 123 };
        grantChanged();
        buttons.SAMPLE_PLAY();
        sockets[3].emit('connect');
        assert.deepStrictEqual(commands[commands.length - 1], Object.assign({ op: 'start', mode: 'sample' }, grant));
        sockets[3].emit('data', Buffer.from('{"event":"ready"}\n'));
        const previouslyDrawn = drawn;
        render();
        assert.strictEqual(drawn, previouslyDrawn + 1);
        evidence = { selector: 'P', selectorMs: 3, speed: 0, speedMs: 3 };
        grant = null;
        grantChanged();
        assert(sockets[3].destroyed);
        render();
        assert.strictEqual(drawn, previouslyDrawn + 1);

        buttons.OPEN_LIVE_PREVIEW();
        assert.strictEqual(hiddenPause, true);
        buttons.SAMPLE_PLAY();
        await Promise.resolve();
        render();
        assert.strictEqual(message, 'Live preview requires H.264. Camera advertises H.265 (HEVC).');
        assert.strictEqual(sockets.length, 4);
        buttons.OPEN_LOCAL_SAMPLE();
        assert.strictEqual(hiddenPause, false);
        buttons.SAMPLE_PLAY();
        sockets[4].emit('error', { code: 'ENOENT' });
        render();
        assert.strictEqual(message, 'Playback helper is missing. Check the Fit Viewer update in MGU Store.');
        buttons.SAMPLE_PLAY();
        sockets[5].emit('connect');
        sockets[5].emit('close');
        render();
        assert.strictEqual(message, 'Playback helper closed before video started.');
    } finally {
        app.emit('shutdown');
    }
}

async function recordingsTest() {
    const application = new EventEmitter();
    const actions = {}, labels = {}, rows = {};
    let shown = false, evidence = null, updatePark, changeVisibility, requested = 0, selection;
    let grant = null, grantChanged, listingRequest, cancelled = false;
    const ui = {
        onClick: (id, action) => { actions[id] = action; },
        onVisible: (action) => { changeVisibility = action; },
        onFocus() {}, isVisible: () => shown, hasFocus: () => true,
        text: (id, value) => { labels[id] = value; },
        visible: (id, value) => { rows[id] = value; },
        enabled() {},
        open(name) { shown = true; changeVisibility(name); },
    };
    const clips = Array.from({ length: 6 }, (_, index) =>
        ({ path: '/CARDV/Movie/clip' + index + '.mp4', time: null, size: 1024 }));
    const camera = {
        listRecordings() {
            requested++;
            if (listingRequest) return { result: listingRequest, cancel() { cancelled = true; } };
            return { result: Promise.resolve(clips), cancel() {} };
        },
    };
    const playback = { open: (mode, file) => { selection = [mode, file]; } };
    startRecordings({ app: application, ui }, camera, playback, (signals, changed) => {
        updatePark = changed;
        return { evidence: () => evidence, stop() {} };
    }, { evidence: () => grant, onChange: (fn) => { grantChanged = fn; } });
    try {
        actions.OPEN_RECORDINGS();
        await actions.RECORDINGS_REFRESH();
        assert.strictEqual(requested, 0);
        evidence = {};
        updatePark();
        await actions.RECORDINGS_REFRESH();
        assert(labels.RECORDING_4.indexOf('clip4.mp4') !== -1);
        actions.RECORDINGS_NEXT();
        assert(labels.RECORDING_0.indexOf('clip5.mp4') !== -1);
        assert.strictEqual(rows.RECORDING_1, false);
        actions.RECORDING_0();
        assert.deepStrictEqual(selection, ['recording', '/CARDV/Movie/clip5.mp4']);
        evidence = null;
        updatePark();
        assert.strictEqual(rows.RECORDING_0, false);
        assert.strictEqual(labels.RECORDING_0, '');
        selection = null;
        actions.RECORDING_0();
        assert.strictEqual(selection, null);

        grant = { passengerSession: 'a'.repeat(24), passengerMs: 123 };
        grantChanged();
        await actions.RECORDINGS_REFRESH();
        actions.RECORDING_0();
        assert.deepStrictEqual(selection, ['recording', '/CARDV/Movie/clip0.mp4']);

        let resolveListing;
        listingRequest = new Promise((resolve) => { resolveListing = resolve; });
        const refresh = actions.RECORDINGS_REFRESH();
        grant = null;
        grantChanged();
        assert(cancelled);
        resolveListing(clips);
        await refresh;
        assert.strictEqual(rows.RECORDING_0, false);
    } finally {
        application.emit('shutdown');
    }
}

async function wifiScreenTest() {
    const application = new EventEmitter();
    const buttons = {}, labels = {}, enabled = {};
    const cameraNetwork = 'Camera Wi-Fi', normalNetwork = 'Home Wi-Fi';
    const sent = [];
    let visible = false, change, onPark, paired, assessments = 0, proof = null;
    let view = { code: 'ok', current: cameraNetwork, currentSaved: true };
    const ui = {
        onClick: (id, fn) => { buttons[id] = fn; },
        onVisible: (fn) => { change = fn; },
        onFocus() {}, isVisible: () => visible, hasFocus: () => true,
        text: (id, value) => { labels[id] = value; },
        enabled: (id, value) => { enabled[id] = value; },
        open(name) { visible = true; change(name); },
    };
    function send(message) {
        sent.push(message);
        return { result: Promise.resolve(message.op === 'status' ? view : { code: 'requested' }), cancel() {} };
    }
    function probeIdentity() {
        assessments++;
        return { result: Promise.resolve({ model: 'Test FITCAMX' }), cancel() {} };
    }
    startWifiScreen({ app: application, ui }, { probeIdentity }, send, (signals, update) => {
        onPark = update;
        return { evidence: () => proof, stop() {} };
    }, { read: () => paired, write: (name) => { paired = name; } });
    function reopen() {
        visible = false;
        change('WIFI');
        buttons.OPEN_WIFI();
    }
    async function until(check) {
        const deadline = Date.now() + 3000;
        while (!check()) {
            if (Date.now() >= deadline) assert.fail('Timed out waiting for the Wi-Fi screen');
            await new Promise((resolve) => setTimeout(resolve, 30));
        }
    }
    try {
        buttons.OPEN_WIFI();
        await buttons.WIFI_PAIR();
        await buttons.WIFI_CONNECT();
        assert.strictEqual(assessments, 0);
        assert.strictEqual(sent.length, 0);
        proof = { selector: 'P', selectorMs: 1000, speed: 0, speedMs: 1100 };
        onPark();
        await until(() => enabled.WIFI_PAIR);
        await buttons.WIFI_PAIR();
        assert.strictEqual(paired, cameraNetwork);
        assert.strictEqual(assessments, 1);
        view = { code: 'ok', current: normalNetwork, currentSaved: true };
        reopen();
        await until(() => enabled.WIFI_CONNECT);
        await buttons.WIFI_CONNECT();
        assert.deepStrictEqual(sent.filter((m) => m.op === 'connect'),
            [Object.assign({ op: 'connect', camera: cameraNetwork, current: normalNetwork }, proof)]);
        view = { code: 'ok', current: cameraNetwork, currentSaved: true, camera: cameraNetwork, previous: normalNetwork };
        reopen();
        await until(() => enabled.WIFI_RESTORE);
        await buttons.WIFI_RESTORE();
        assert.deepStrictEqual(sent.filter((m) => m.op === 'restore'), [Object.assign({ op: 'restore' }, proof)]);
        proof = null;
        onPark();
        await buttons.WIFI_RESTORE();
        assert.strictEqual(sent.filter((m) => m.op === 'restore').length, 1);
        assert.strictEqual(labels.WIFI_PREVIOUS, '');
        assert.strictEqual(enabled.WIFI_RESTORE, false);
    } finally {
        application.emit('shutdown');
    }
}

async function main() {
    protocolTests();
    await transportTests();
    await streamFormatTests();
    await screenTests();
    await cameraChecksTest();
    await recordingsTest();
    await wifiScreenTest();
    await vehicleSignalsTests();
    await signalPollingTest();
    await parkMonitorTest();
    await passengerViewingTest();
    await localSampleTest();
    console.log('Fit Viewer XML, HTTP, and screen tests passed on Node ' + process.version);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
