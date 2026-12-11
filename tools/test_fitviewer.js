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
const { startLocalSample, recordingFailure } = require(path.join(app, 'local-sample'));
const { startCameraChecks } = require(path.join(app, 'camera-checks'));
const { startRecordings } = require(path.join(app, 'recordings'));
const { startWifiScreen } = require(path.join(app, 'wifi-screen'));
const { watchScreen } = require(path.join(app, 'screen-visibility'));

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

async function viewSwitchTests() {
    const seen = [], sockets = new Set();
    let handler;
    const active = '<Function><Cmd>2016</Cmd><Status>1</Status></Function>';
    const ack = '<Function><Cmd>3028</Cmd><Status>0</Status></Function>';
    const server = http.createServer((req, res) => { seen.push(req.url); handler(req, res); });
    server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const camera = createCamera({ host: '127.0.0.1', port: server.address().port, apiPath: '/api/', timeoutMs: 100 });
    try {
        for (const view of [0, 1, 2]) {
            seen.length = 0;
            handler = (req, res) => res.end(req.url.indexOf('cmd=3028') >= 0 ? ack : active);
            assert.strictEqual(await camera.switchView(view).result, view);
            assert.deepStrictEqual(seen, ['/api/?custom=1&cmd=3014', '/api/?custom=1&cmd=3028&par=' + view, '/api/?custom=1&cmd=3014']);
        }
        for (const view of [-1, 3, '1', true, 1.5]) assert.throws(() => camera.switchView(view), code('view'));
        for (const state of ['0', '-1']) {
            seen.length = 0;
            handler = (req, res) => res.end(active.replace('<Status>1', '<Status>' + state));
            await rejects(camera.switchView(0).result, 'recordingUnconfirmed');
            assert.strictEqual(seen.length, 1);
        }
        for (const reply of [ack.replace('<Status>0', '<Status>-256'), '<Function/>', ack.replace('3028', '2001')]) {
            seen.length = 0;
            handler = (req, res) => res.end(req.url.indexOf('cmd=3028') >= 0 ? reply : active);
            await rejects(camera.switchView(1).result, reply.indexOf('-256') >= 0 ? 'camera' : 'xml');
            assert.strictEqual(seen.length, 2);
        }
        let checks = 0;
        handler = (req, res) => res.end(req.url.indexOf('cmd=3028') >= 0 ? ack : ++checks === 1 ? active : active.replace('<Status>1', '<Status>0'));
        await rejects(camera.switchView(2).result, 'recordingUnconfirmed');
        handler = () => {};
        const cancelled = camera.switchView(0); cancelled.cancel();
        await rejects(cancelled.result, 'cancelled');
        await rejects(camera.switchView(0).result, 'timeout');
    } finally {
        sockets.forEach((socket) => socket.destroy());
        await new Promise((resolve) => server.close(resolve));
    }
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
    let visible = false, visibility, open;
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
    startCameraChecks({ app: application, ui }, camera);
    try {
        buttons.OPEN_CAMERA_CHECKS();
        assert.strictEqual(open, 'CAMERA_CHECKS');
        visible = true;
        visibility(open);
        const first = buttons.RUN_CAMERA_CHECKS();
        await buttons.RUN_CAMERA_CHECKS();
        assert.strictEqual(codec.length, 1);
        visible = false;
        visibility(open);
        assert(codec[0].cancelled);
        codec[0].resolve('H.264');
        await first;
        assert.strictEqual(labels.CHECKS_CODEC, '');
        assert.strictEqual(listings, 0);
        visible = true;
        visibility(open);
        const next = buttons.RUN_CAMERA_CHECKS();
        codec[1].resolve('H.265 (HEVC)');
        await next;
        assert.strictEqual(labels.CHECKS_CODEC, 'Live format: H.265 (HEVC)');
        assert.strictEqual(labels.CHECKS_SD, 'SD recordings: 1');
        visible = false;
        visibility(open);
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

async function visibilityTest() {
    const application = new EventEmitter();
    let shown = true, focused = true, top = 'TEST', visibleChange, focusChange, topChange;
    let eligible, observed;
    const ui = {
        onVisible: (fn) => { visibleChange = fn; },
        onFocus: (fn) => { focusChange = fn; },
        onTop: (fn) => { topChange = fn; },
        isVisible: () => shown, hasFocus: () => focused, topScreen: () => top,
    };
    eligible = watchScreen({ app: application, ui }, 'TEST', () => { observed = eligible(); });
    assert(eligible());
    application.emit('changeVisibility', { visible: false });
    assert.strictEqual(observed, false);
    application.emit('changeVisibility', { visible: true });
    assert.strictEqual(observed, true);
    focused = false;
    focusChange('TEST');
    assert.strictEqual(observed, false);
    focused = true;
    top = 'OTHER';
    topChange(top);
    assert.strictEqual(observed, false);
    top = 'TEST';
    topChange(top);
    assert.strictEqual(observed, true);
    shown = false;
    visibleChange('TEST', false);
    assert.strictEqual(observed, false);
    shown = true;
    visibleChange('TEST', true);
    assert.strictEqual(observed, true);
    application.emit('shutdown');
    assert.strictEqual(observed, false);
    application.emit('entryPointExecute');
    visibleChange('TEST', true);
    assert.strictEqual(observed, false);
}

async function localSampleTest() {
    let shown = true, focused = true, render, attached = 0, dropped = 0, drawn = 0;
    const commands = [], buttons = {}, sockets = [], recorded = [], app = new EventEmitter();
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
    const playback = startLocalSample({ app, ui, display: { gpu }, canvas: () => cv, loop: (s, fps, fn) => { render = fn; },
        diagnostics: { record: (code, fields) => recorded.push({ code, fields }) },
        hideButton: (id, hidden) => { if (id === 'SAMPLE_PAUSE') hiddenPause = hidden; } },
        camera, connect);
    try {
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
        await new Promise((resolve) => setTimeout(resolve, 250));
        assert(commands.some((command) => command.op === 'lease'));
        commands.forEach((command, index) => {
            assert.strictEqual(command.sequence, index + 1);
            assert.strictEqual(command.leaseMs, undefined);
        });

        app.emit('changeVisibility', { visible: false });
        assert(sockets[0].destroyed);
        assert.strictEqual(dropped, 1);
        render();
        assert.strictEqual(drawn, 1);

        app.emit('changeVisibility', { visible: true });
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
        buttons.SAMPLE_PLAY();
        sockets[3].emit('connect');
        const start = commands[commands.length - 1];
        assert.strictEqual(start.mode, 'sample');
        assert.strictEqual(start.sequence, 1);
        assert.strictEqual(start.leaseMs, undefined);
        assert.strictEqual(start.selector, undefined);
        assert.strictEqual(start.passengerSession, undefined);
        sockets[3].emit('data', Buffer.from('{"event":"ready"}\n'));
        sockets[3].emit('close');
        assert(sockets[3].destroyed);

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
        for (const [reason, expected] of [
            ['protocol_sequence', 'Playback protocol mismatch. Update both Fit Viewer and its helper.'],
            ['session_limit', 'Viewing session ended. Select Play to start another session.'],
            ['heartbeat_timeout', 'Playback helper heartbeat timed out. Select Play to retry.'],
        ]) {
            buttons.SAMPLE_PLAY();
            const socket = sockets[sockets.length - 1];
            socket.emit('connect');
            socket.emit('data', Buffer.from(JSON.stringify({ event: 'lease_expired', reason }) + '\n'));
            render();
            assert.strictEqual(message, expected);
            assert(socket.destroyed);
        }

        playback.open('recording', '/CARDV/Movie/progress.mp4');
        playback.play();
        const recording = sockets[sockets.length - 1];
        recording.emit('connect');
        const progress = JSON.stringify({ event: 'progress', diagnostic: { stage: 'prepare', detail: 'started' } }) + '\n';
        recording.emit('data', Buffer.from(progress));
        recording.emit('data', Buffer.from('{"event":"ready"}\n' + progress));
        render();
        assert(!recording.destroyed, 'valid progress after ready must not stop recording playback');
        assert.strictEqual(message, 'Playing recording.');
        recording.emit('data', Buffer.from(progress.repeat(40)));
        assert(!recording.destroyed, 'coalesced valid progress frames are bounded per line, not per chunk');
        buttons.SAMPLE_PAUSE();
        recording.emit('data', Buffer.from('{"event":"paused"}\n' + progress));
        render(); assert.strictEqual(message, 'Paused.'); assert(!recording.destroyed);
        recording.emit('data', Buffer.from('{"event":"too_large"}\n'));
        render(); assert(recording.destroyed); assert(message.includes('buffer limit'));
        assert(!recorded.slice(-5).some(row => row.code === 'invalid_reply'));
        for (const oversized of ['x'.repeat(2049) + '\n', 'x'.repeat(2049)]) {
            playback.play();
            const invalid = sockets[sockets.length - 1]; invalid.emit('connect');
            invalid.emit('data', Buffer.from(oversized));
            assert(invalid.destroyed, 'an oversized frame/unterminated remainder still fails closed');
        }


    } finally {
        app.emit('shutdown');
    }
}

async function recordingsTest() {
    const application = new EventEmitter();
    const actions = {}, labels = {}, rows = {};
    let shown = false, changeVisibility, requested = 0, selection;
    let listingRequest, cancelled = false, played = 0;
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
        ({ path: '/CARDV/Movie/clip' + index + '.mp4', time: null, size: index === 5 ? 384 * 1024 * 1024 : index === 1 ? 2 * 1024 * 1024 * 1024 + 1 : 1024 }));
    const camera = {
        listRecordings() {
            requested++;
            if (listingRequest) return { result: listingRequest, cancel() { cancelled = true; } };
            return { result: Promise.resolve(clips), cancel() {} };
        },
    };
    const playback = { open: (mode, file) => { selection = [mode, file]; }, play: () => { played++; } };
    startRecordings({ app: application, ui }, camera, playback);
    try {
        actions.OPEN_RECORDINGS();
        await new Promise(setImmediate);
        assert.strictEqual(requested, 1, 'opening automatically reads the SD card once');
        assert(labels.RECORDING_4.indexOf('clip4.mp4') !== -1);
        actions.RECORDINGS_NEXT();
        assert(labels.RECORDING_0.indexOf('clip5.mp4') !== -1);
        assert.strictEqual(rows.RECORDING_1, false);
        actions.RECORDING_0();
        assert.deepStrictEqual(selection, ['recording', '/CARDV/Movie/clip5.mp4']);
        assert.strictEqual(played, 1, 'selection starts playback automatically');
        shown = false;
        changeVisibility('RECORDINGS', false);
        assert.strictEqual(rows.RECORDING_0, false);
        assert.strictEqual(labels.RECORDING_0, '');
        selection = null;
        actions.RECORDING_0();
        assert.strictEqual(selection, null);
        assert.strictEqual(played, 1, 'hidden selection must not play');

        actions.OPEN_RECORDINGS();
        await new Promise(setImmediate);
        actions.RECORDING_0();
        assert.deepStrictEqual(selection, ['recording', '/CARDV/Movie/clip0.mp4']);
        const beforeOversize = played;
        selection = null;
        actions.RECORDING_1();
        assert.strictEqual(selection, null);
        assert.strictEqual(played, beforeOversize);
        assert(labels.RECORDINGS_STATUS.indexOf('2 GiB') >= 0);

        let resolveListing;
        listingRequest = new Promise((resolve) => { resolveListing = resolve; });
        const refresh = actions.RECORDINGS_REFRESH();
        application.emit('changeVisibility', { visible: false });
        assert(cancelled);
        resolveListing(clips);
        await refresh;
        assert.strictEqual(rows.RECORDING_0, false);
        listingRequest = Promise.reject({ code: 'network' });
        application.emit('changeVisibility', { visible: true });
        await new Promise(setImmediate);
        const failedCount = requested;
        changeVisibility('RECORDINGS', true);
        assert.strictEqual(requested, failedCount, 'failed auto-load does not retry on duplicate visibility events');
        assert(labels.RECORDINGS_STATUS.indexOf('Showing cached recordings') >= 0);
        assert(rows.RECORDING_0, 'failed refresh preserves cached rows');
        listingRequest = Promise.resolve([]);
        await actions.RECORDINGS_REFRESH();
        assert.strictEqual(labels.RECORDINGS_STATUS, 'No recordings found.');
    } finally {
        application.emit('shutdown');
    }
}

async function wifiScreenTest() {
    const application = new EventEmitter();
    const buttons = {}, labels = {}, enabled = {};
    const cameraNetwork = 'Camera Wi-Fi', normalNetwork = 'Home Wi-Fi';
    const sent = [];
    let visible = false, change, paired, assessments = 0;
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
    startWifiScreen({ app: application, ui }, { probeIdentity }, send,
        { read: () => paired, write: (name) => { paired = name; } });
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
        await until(() => enabled.WIFI_PAIR);
        await buttons.WIFI_PAIR();
        assert.strictEqual(paired, cameraNetwork);
        assert.strictEqual(assessments, 1);
        view = { code: 'ok', current: normalNetwork, currentSaved: true };
        reopen();
        await until(() => enabled.WIFI_CONNECT);
        await buttons.WIFI_CONNECT();
        assert.deepStrictEqual(sent.filter((m) => m.op === 'connect'),
            [{ op: 'connect', camera: cameraNetwork, current: normalNetwork }]);
        view = { code: 'ok', current: cameraNetwork, currentSaved: true, camera: cameraNetwork, previous: normalNetwork };
        reopen();
        await until(() => enabled.WIFI_RESTORE);
        await buttons.WIFI_RESTORE();
        assert.deepStrictEqual(sent.filter((m) => m.op === 'restore'), [{ op: 'restore' }]);
        application.emit('changeVisibility', { visible: false });
        await buttons.WIFI_RESTORE();
        assert.strictEqual(sent.filter((m) => m.op === 'restore').length, 1);
        assert.strictEqual(labels.WIFI_PREVIOUS, '');
        assert.strictEqual(enabled.WIFI_RESTORE, false);
    } finally {
        application.emit('shutdown');
    }
}

async function main() {
    assert(recordingFailure('decoder_failed', {stage:'worker',detail:'worker_exit',workerExit:4}).includes('decoder exited (4)'));
    assert(recordingFailure('decoder_failed', {stage:'worker',detail:'worker_exit',workerSignal:11}).includes('decoder stopped (signal 11)'));
    assert(recordingFailure('media_failed', {stage:'worker',detail:'size_or_space'}).includes('feedback'));
    assert(recordingFailure('media_failed', { workerSignal: 9 }).includes('signal 9'));
    assert(recordingFailure('media_failed', { detail: 'worker_exception', exception: 'AttributeError' }).includes('AttributeError'));
    assert(recordingFailure('media_failed', { workerExit: 7, detail: 'checking_space' }).includes('checking space'));
    assert(recordingFailure('media_failed', { detail: 'http_status', httpStatus: 404 }).includes('HTTP 404'));
    assert(recordingFailure('unsupported', { codec: 'hevc' }).includes('H.265/HEVC'));
    assert(recordingFailure('unsupported', { codec: 'h264', width: 3840, height: 2160 }).includes('3840x2160'));
    assert(!recordingFailure('media_failed', { codec: 'h264', width: 2560, height: 1440 }).includes('Playback currently'));
    assert(recordingFailure('unsupported', { codec: 'h264', width: 2562, height: 1440 }).includes('2560x1440'));
    const { GUARDS, mediaGuard } = require(path.join(app, 'media-guard'));
    const { mediaFields } = require(path.join(app, 'diagnostics'));
    Object.keys(GUARDS).forEach((value) => {
        const workerExit = Number(value), row = { stage: workerExit === 52 ? 'configuration' : 'prepare', detail: workerExit === 47 ? 'invalid_length' : workerExit >= 50 && workerExit !== 52 ? 'local_io' : 'size_or_space', workerExit };
        assert.strictEqual(mediaFields(row).workerExit, workerExit);
        assert(recordingFailure('too_large', row).includes(GUARDS[value][1]));
        assert.strictEqual(mediaGuard(row)[0], GUARDS[value][0]);
        assert.strictEqual(mediaGuard(Object.assign({}, row, { stage: 'download' })), null);
    });
    assert.strictEqual(mediaGuard({stage:'prepare',detail:'size_or_space',workerExit:5}), null, 'legacy errors remain generic');
    protocolTests();
    await transportTests();
    await viewSwitchTests();
    await streamFormatTests();
    await screenTests();
    await cameraChecksTest();
    await recordingsTest();
    await wifiScreenTest();
    await vehicleSignalsTests();
    await signalPollingTest();
    await visibilityTest();
    await localSampleTest();
    console.log('Fit Viewer XML, HTTP, and screen tests passed on Node ' + process.version);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
