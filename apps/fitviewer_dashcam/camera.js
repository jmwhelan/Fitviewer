'use strict';

const http = require('http');
const net = require('net');
const { parseIdentity, parseRecordings, cameraError } = require('./camera-xml');

const IDENTITY_LIMIT = 64 * 1024;
const LIST_LIMIT = 4 * 1024 * 1024;
const NETWORK_CODES = ['EACCES', 'EPERM', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'];

function createCamera(options) {
    const { host = '192.168.1.254', port = 80, timeoutMs = 5000 } = options || {};
    if (typeof host !== 'string' || net.isIP(host) !== 4 || !Number.isInteger(port) || port < 1 || port > 65535 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('Invalid camera endpoint or timeout');

    function get(command, limit, parse) {
        let cancel;
        const result = new Promise((resolve, reject) => {
            let req;
            let done = false;
            const timer = setTimeout(() => fail('timeout'), timeoutMs);

            function fail(code, cause) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (req) req.destroy();
                const error = cameraError(code);
                if (code === 'network' && cause && NETWORK_CODES.indexOf(cause.code) !== -1) error.networkCode = cause.code;
                reject(error);
            }

            cancel = () => fail('cancelled');
            req = http.get({
                hostname: host, port, agent: false, path: '/?custom=1&cmd=' + command,
                headers: { Accept: 'application/xml, text/xml', 'Accept-Encoding': 'identity' },
            }, (res) => {
                res.on('error', (err) => fail('network', err));
                res.on('aborted', () => fail('network'));
                if (res.statusCode !== 200) return fail('http');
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

    return {
        probeIdentity: () => get(3504, IDENTITY_LIMIT, parseIdentity),
        listRecordings: () => get(3015, LIST_LIMIT, parseRecordings),
    };
}

module.exports = { createCamera };
