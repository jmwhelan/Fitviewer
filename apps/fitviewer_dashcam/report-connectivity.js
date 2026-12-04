// Explicit synthetic connectivity probe only; never called during camera operation.
'use strict';
const https = require('https'), crypto = require('crypto');
const { URL } = require('url');
function probe(endpoint, options = {}) {
    let address;
    try { address = new URL(endpoint); } catch (error) { throw new Error('invalid_endpoint'); }
    if (address.protocol !== 'https:' || !/^[a-z0-9][a-z0-9.-]*\.workers\.dev$/.test(address.hostname) ||
        address.username || address.password || address.port || address.pathname !== '/v1/connectivity' || address.search || address.hash)
        throw new Error('invalid_endpoint');
    const timeoutMs = options.timeoutMs === undefined ? 5000 : options.timeoutMs;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) throw new Error('invalid_timeout');
    const request = options.request || https.request;
    const nonce = crypto.randomBytes(16).toString('hex');
    const body = JSON.stringify({ schemaVersion: 1, nonce, synthetic: 'fitviewer-connectivity-synthetic-v1' });
    let req, response, cancel;
    const result = new Promise((resolve, reject) => {
        let done = false;
        const finish = (code, value) => {
            if (done) return;
            done = true; clearTimeout(timer);
            if (response) response.destroy();
            if (req) req.destroy();
            if (code) { const error = new Error(code); error.code = code; reject(error); }
            else resolve(value);
        };
        const timer = setTimeout(() => finish('timeout'), timeoutMs);
        cancel = () => finish('cancelled');
        try {
            req = request({ hostname: address.hostname, port: 443, path: address.pathname, method: 'POST', agent: false,
                secureProtocol: 'TLSv1_2_method', rejectUnauthorized: true,
                headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
                response = res;
                const tls = res.socket && typeof res.socket.getProtocol === 'function' ? res.socket.getProtocol() : '';
                res.on('error', () => finish('network'));
                res.on('aborted', () => finish('network'));
                if (!res.socket || res.socket.authorized !== true || tls !== 'TLSv1.2') return finish('tls_failed');
                if (res.statusCode >= 300 && res.statusCode < 400) return finish('redirect_refused');
                if (res.statusCode !== 200) return finish('http_status');
                if (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') return finish('invalid_response');
                if (!/^application\/json(?:;|$)/i.test(res.headers['content-type'] || '')) return finish('invalid_response');
                const chunks = [];
                let bytes = 0;
                res.on('data', (chunk) => {
                    if (done) return;
                    bytes += chunk.length;
                    if (bytes > 2048) return finish('too_large');
                    chunks.push(chunk);
                });
                res.on('end', () => {
                    if (done) return;
                    let value;
                    try {
                        const text = Buffer.concat(chunks, bytes).toString('utf8');
                        if (!Buffer.from(text).equals(Buffer.concat(chunks, bytes))) return finish('invalid_response');
                        value = JSON.parse(text);
                    } catch (error) { return finish('invalid_response'); }
                    if (!value || Object.keys(value).sort().join(',') !== 'nonce,ok,receivedAt,schemaVersion' ||
                        value.schemaVersion !== 1 || value.ok !== true || value.nonce !== nonce ||
                        typeof value.receivedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.receivedAt)) return finish('invalid_response');
                    try { if (new Date(value.receivedAt).toISOString() !== value.receivedAt) return finish('invalid_response'); } catch (error) { return finish('invalid_response'); }
                    finish(null, { ok: true, schemaVersion: 1, receivedAt: value.receivedAt, tls, certificateVerified: true });
                });
            });
            req.on('error', (error) => finish(/CERT|TLS|SSL|EPROTO/.test(error.code || '') ? 'tls_failed' : 'network'));
            req.end(body);
        } catch (error) { finish('network'); }
    });
    return { result, cancel: () => cancel() };
}
module.exports = { probe };
