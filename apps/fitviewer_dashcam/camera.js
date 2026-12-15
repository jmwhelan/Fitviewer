'use strict';

const http = require('http');
const net = require('net');
const { parseIdentity, parseRecordings, parseStreamEndpoint, parseViewAck, parseRecordingActive, cameraError } = require('./camera-xml');
const { describe } = require('./rtsp-description');

const IDENTITY_LIMIT = 64 * 1024;
const LIST_LIMIT = 4 * 1024 * 1024;
const NETWORK_CODES = ['EACCES', 'EPERM', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'];
const UNAVAILABLE_DETAILS = ['camera', 'xml', 'http', 'size', 'network', 'timeout'];
const UNSUPPORTED_ADDRESS_STATUS = [404, 405, 501];

function describeFailure(error) {
    if (error.stage === 'rtsp') {
        const prefix = error.defaultEndpoint ? 'Default live stream' : 'Live stream';
        if (error.code === 'timeout') return prefix + ' did not answer the format check.';
        if (error.code === 'network') return prefix + ' could not be reached over Wi-Fi.';
        if (error.code === 'size') return prefix + ' sent a description that was too large.';
        return prefix + ' did not return a usable RTSP description.';
    }
    if (error.code === 'timeout' || error.code === 'network') return 'Camera did not answer the live address request. Check Wi-Fi.';
    if (error.code === 'endpoint') return 'Camera returned an invalid live stream address.';
    if (error.httpStatus) return 'Camera live address request returned HTTP ' + error.httpStatus + '.';
    if (error.code === 'size') return 'Camera live address reply exceeded the size limit.';
    if (error.code === 'http') return 'Camera live address reply used an unsupported encoding.';
    return 'Camera did not return a usable live stream address.';
}

function createCamera(options, describeStream = describe) {
    const { host = '192.168.1.254', port = 80, timeoutMs = 5000, apiPath = '/', streamEndpoint = null, fallbackEndpoint = null } = options || {};
    if (typeof host !== 'string' || net.isIP(host) !== 4 || !Number.isInteger(port) || port < 1 || port > 65535 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('Invalid camera endpoint or timeout');

    function get(command, limit, parse, remainingMs = timeoutMs, parameter) {
        let cancel;
        const result = new Promise((resolve, reject) => {
            let req;
            let done = false;
            const timer = setTimeout(() => fail('timeout'), remainingMs);

            function fail(code, cause) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (req) req.destroy();
                const error = cameraError(code);
                if (code === 'network' && cause && NETWORK_CODES.indexOf(cause.code) !== -1) error.networkCode = cause.code;
                if (code === 'http' && Number.isInteger(cause) && cause >= 100 && cause <= 599) error.httpStatus = cause;
                reject(error);
            }

            cancel = () => fail('cancelled');
            req = http.get({
                hostname: host, port, agent: false, path: apiPath + '?custom=1&cmd=' + command + (parameter === undefined ? '' : '&par=' + parameter),
                headers: Object.assign({ Accept: 'application/xml, text/xml', 'Accept-Encoding': 'identity' },
                    command === 3015 ? { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' } : {}),
            }, (res) => {
                res.on('error', (err) => fail('network', err));
                res.on('aborted', () => fail('network'));
                if (res.statusCode !== 200) return fail('http', res.statusCode);
                if (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') return fail('http');
                if (Number(res.headers['content-length']) > limit) return fail('size');

                const chunks = [];
                let bytes = 0;
                res.on('data', (chunk) => {
                    if (done) return;
                    bytes += chunk.length;
                    if (bytes > limit) return fail('size');
                    chunks.push(chunk);
                });
                res.on('end', () => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    try { resolve(parse(Buffer.concat(chunks, bytes))); }
                    catch (err) { reject(err); }
                });
            });
            req.on('error', (err) => fail('network', err));
        });
        return { result, cancel };
    }

    // Listing the SD card may involve a slow directory scan. Retry only
    // transient read failures, never malformed/oversized replies or writes.
    function listRecordings() {
        let pending = null, timer = null, done = false, rejectResult;
        const wait = Math.min(250, Math.max(1, Math.floor(timeoutMs / 10)));
        const perAttempt = Math.min(10000, timeoutMs * 2);
        const result = new Promise((resolve, reject) => {
            rejectResult = reject;
            function attempt(n) {
                if (done) return;
                pending = get(3015, LIST_LIMIT, parseRecordings, perAttempt);
                pending.result.then((clips) => {
                    if (done) return;
                    done = true; resolve(clips);
                }, (error) => {
                    if (done) return;
                    pending = null;
                    if (n < 3 && ['timeout', 'network'].indexOf(error.code) !== -1) {
                        timer = setTimeout(() => { timer = null; attempt(n + 1); }, wait * n);
                    } else { done = true; reject(error); }
                });
            }
            attempt(1);
        });
        return { result, cancel() {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            if (pending) pending.cancel();
            rejectResult(cameraError('cancelled'));
        } };
    }

    function probeIdentity() {
        const started = process.hrtime();
        const unavailable = { model: null, firmware: null };
        let cancelled = false;
        let pending = get(3504, IDENTITY_LIMIT, parseIdentity);
        const result = pending.result.catch((err) => {
            if (cancelled) throw cameraError('cancelled');
            if (err.code !== 'camera') throw err;

            // A camera status already establishes reachability. Try the alternate
            // model query with whatever time remains from the original check.
            const [seconds, nanoseconds] = process.hrtime(started);
            const remaining = timeoutMs - Math.ceil(seconds * 1000 + nanoseconds / 1e6);
            if (remaining <= 0) return unavailable;
            pending = get(3012, IDENTITY_LIMIT, (bytes) => parseIdentity(bytes, 3012), remaining);
            return pending.result.catch((fallbackError) => {
                if (UNAVAILABLE_DETAILS.indexOf(fallbackError.code) !== -1) return unavailable;
                throw fallbackError;
            });
        });
        return { result, cancel: () => { cancelled = true; pending.cancel(); } };
    }

    function streamDetails() {
        let cancelled = false;
        let defaultEndpoint = false;
        let pending = streamEndpoint ? { result: Promise.resolve(streamEndpoint), cancel() {} } :
            get(2019, IDENTITY_LIMIT, (bytes) => parseStreamEndpoint(bytes, host));
        const result = pending.result.catch((error) => {
            if (cancelled) throw cameraError('cancelled');
            const unavailable = ['noEndpoint', 'camera', 'xml'].indexOf(error.code) !== -1 ||
                UNSUPPORTED_ADDRESS_STATUS.indexOf(error.httpStatus) !== -1;
            if (!unavailable) throw error;
            // Probe a fixed same-camera address when this firmware cannot supply one.
            defaultEndpoint = true;
            return fallbackEndpoint || { host, port: 554, uri: 'rtsp://' + host + '/xxx.mov' };
        }).then((endpoint) => {
            if (cancelled) throw cameraError('cancelled');
            pending = describeStream(endpoint, timeoutMs);
            return pending.result.then((format) => ({ endpoint, format }), (error) => {
                error.stage = 'rtsp';
                error.defaultEndpoint = defaultEndpoint;
                throw error;
            });
        });
        return { result, cancel: () => { cancelled = true; pending.cancel(); } };
    }

    function switchView(view) {
        if (!Number.isInteger(view) || view < 0 || view > 2) throw cameraError('view');
        let cancelled = false;
        let pending = get(3014, IDENTITY_LIMIT, parseRecordingActive);
        const result = pending.result.then(() => {
            if (cancelled) throw cameraError('cancelled');
            pending = get(3028, IDENTITY_LIMIT, parseViewAck, timeoutMs, view);
            return pending.result;
        }).then(() => {
            if (cancelled) throw cameraError('cancelled');
            pending = get(3014, IDENTITY_LIMIT, parseRecordingActive);
            return pending.result;
        }).then(() => {
            if (cancelled) throw cameraError('cancelled');
            return view;
        });
        return { result, cancel: () => { cancelled = true; pending.cancel(); } };
    }

    return {
        probeIdentity,
        streamDetails,
        switchView,
        probeStreamFormat() {
            const request = streamDetails();
            return { result: request.result.then((details) => details.format), cancel: request.cancel };
        },
        listRecordings,
    };
}

module.exports = { createCamera, describeFailure };
