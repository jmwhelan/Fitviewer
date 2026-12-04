import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
const url = 'https://probe.example.workers.dev/v1/connectivity';
const env = () => ({ EXPIRES_AT: new Date(Date.now() + 60000).toISOString() });
const payload = () => ({ schemaVersion: 1, nonce: 'a'.repeat(32), synthetic: 'fitviewer-connectivity-synthetic-v1' });
const request = (value, options = {}) => new Request(options.url || url, { method: options.method || 'POST', headers: { 'content-type': 'application/json', ...options.headers }, body: (options.method === 'GET') ? undefined : typeof value === 'string' ? value : JSON.stringify(value) });
test('synthetic-only success has fixed bounded output and no caching', async () => {
    const response = await worker.fetch(request(payload()), env());
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json(); assert.deepEqual(Object.keys(result).sort(), ['nonce', 'ok', 'receivedAt', 'schemaVersion']);
    assert.equal(result.nonce, payload().nonce); assert.equal(result.ok, true);
});
test('credentials, real reports, other fields and malformed requests are refused without echo', async () => {
    const inputs = [request({ ...payload(), event: { password: 'SECRET', path: 'PRIVATE_CLIP' } }),
        request({ ...payload(), synthetic: 'PRIVATE_CLIP' }), request({ ...payload(), nonce: 'SECRET' }),
        request('{'), request(payload(), { headers: { Authorization: 'Bearer SECRET' } }),
        request(payload(), { headers: { Cookie: 'SECRET' } })];
    for (const input of inputs) { const response = await worker.fetch(input, env()); assert.equal(response.status, 400); assert(!/SECRET|PRIVATE_CLIP/.test(await response.text())); }
});
test('body bytes, path, method and expiry fail closed', async () => {
    const cases = [[request('x'.repeat(513)), 413], [request(payload(), { url: url + '?secret=SECRET' }), 404],
        [request(payload(), { method: 'GET' }), 405], [request(payload(), { headers: { 'content-type': 'text/plain' } }), 415]];
    for (const [input, status] of cases) assert.equal((await worker.fetch(input, env())).status, status);
    assert.equal((await worker.fetch(request(payload()), {})).status, 410);
    assert.equal((await worker.fetch(request(payload()), { EXPIRES_AT: '2000-01-01' })).status, 410);
});
test('a stalled body has a bounded deadline', async () => {
    const body = new ReadableStream({ start() {} });
    const input = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' });
    const response = await worker.fetch(input, env()); assert.equal(response.status, 408);
});
