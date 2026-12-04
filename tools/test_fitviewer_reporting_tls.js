// Local TLS proof, including certificate rejection. No public network requests.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), https = require('https');
const app = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { probe } = require(path.join(app, 'report-connectivity'));
async function main() {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fitviewer-tls-'));
    const key = path.join(folder, 'key.pem'), cert = path.join(folder, 'cert.pem'), config = path.join(folder, 'openssl.cnf');
    const host = 'probe.fitviewer-test.workers.dev', endpoint = 'https://' + host + '/v1/connectivity';
    fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=' + host + '\n[ext]\nsubjectAltName=DNS:' + host + '\nbasicConstraints=critical,CA:TRUE\n');
    const generated = cp.spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-sha256', '-config', config, '-keyout', key, '-out', cert], { stdio: 'ignore' });
    assert.strictEqual(generated.status, 0, 'temporary TLS certificate generation');
    const sockets = new Set();
    let mode = 'ok', requests = 0;
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), secureProtocol: 'TLSv1_2_method' }, (req, res) => {
        requests++;
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            const input = JSON.parse(body);
            assert.strictEqual(req.method, 'POST'); assert.strictEqual(req.url, '/v1/connectivity');
            assert.strictEqual(input.synthetic, 'fitviewer-connectivity-synthetic-v1');
            assert.deepStrictEqual(Object.keys(input).sort(), ['nonce', 'schemaVersion', 'synthetic']);
            assert.strictEqual(req.headers.authorization, undefined);
            if (mode === 'timeout') return;
            if (mode === 'disconnect') return req.socket.destroy();
            res.setHeader('content-type', 'application/json');
            if (mode === 'redirect') { res.writeHead(302, { Location: 'https://example.test/PRIVATE' }); return res.end(); }
            if (mode === 'large') return res.end('x'.repeat(2049));
            const value = { schemaVersion: 1, ok: true, nonce: input.nonce, receivedAt: new Date().toISOString() };
            if (mode === 'nonce') value.nonce = '0'.repeat(32);
            if (mode === 'extra') value.password = 'SECRET';
            res.end(JSON.stringify(value));
        });
    });
    server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
    server.on('clientError', () => {});
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    function transport(trusted) {
        return (options, callback) => {
            assert.strictEqual(options.rejectUnauthorized, true);
            assert.strictEqual(options.secureProtocol, 'TLSv1_2_method');
            const opts = Object.assign({}, options, { port: server.address().port, family: 4, lookup: (name, lookupOptions, done) => done(null, '127.0.0.1', 4) });
            if (trusted) opts.ca = fs.readFileSync(cert);
            return https.request(opts, callback);
        };
    }
    async function rejected(request, code) {
        try { await request.result; assert.fail('should reject'); } catch (error) { assert.strictEqual(error.code, code); assert(!/PRIVATE|SECRET/.test(error.message)); }
    }
    try {
        const result = await probe(endpoint, { request: transport(true) }).result;
        assert.strictEqual(result.ok, true); assert.strictEqual(result.tls, 'TLSv1.2'); assert.strictEqual(result.certificateVerified, true);
        await rejected(probe(endpoint, { request: transport(false) }), 'tls_failed');
        for (const pair of [['redirect', 'redirect_refused'], ['large', 'too_large'], ['nonce', 'invalid_response'], ['extra', 'invalid_response'], ['disconnect', 'network'], ['timeout', 'timeout']]) {
            mode = pair[0]; const before = requests;
            await rejected(probe(endpoint, { request: transport(true), timeoutMs: 250 }), pair[1]);
            assert.strictEqual(requests, before + 1, 'no redirects or automatic retries');
        }
        const cancelled = probe(endpoint, { request: transport(true) }); cancelled.cancel(); await rejected(cancelled, 'cancelled');
        for (const value of ['http://' + host + '/v1/connectivity', 'https://user:SECRET@' + host + '/v1/connectivity', endpoint + '?token=SECRET', 'https://127.0.0.1/v1/connectivity', 'https://' + host + '/other']) assert.throws(() => probe(value), /invalid_endpoint/);
        console.log('Explicit TLS 1.2 probe: trusted certificate, untrusted refusal, deadline, disconnect, cancellation, redirect and response bounds passed on ' + process.version);
    } finally {
        sockets.forEach((socket) => socket.destroy()); await new Promise((resolve) => server.close(resolve));
        fs.readdirSync(folder).forEach((name) => fs.unlinkSync(path.join(folder, name))); fs.rmdirSync(folder);
    }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
