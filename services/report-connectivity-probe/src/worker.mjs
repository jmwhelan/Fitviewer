// Temporary Step 1 endpoint. No bindings, GitHub calls, credentials or storage.
const MAX_BYTES = 512;
function reply(status, value) {
    return new Response(JSON.stringify(value), { status, headers: {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff' } });
}
export default {
    async fetch(request, env) {
        const expires = Date.parse((env && env.EXPIRES_AT) || '');
        if (!Number.isFinite(expires) || Date.now() >= expires) return reply(410, { ok: false, code: 'expired' });
        const url = new URL(request.url);
        if (url.pathname !== '/v1/connectivity' || url.search) return reply(404, { ok: false, code: 'not_found' });
        if (request.method !== 'POST') return reply(405, { ok: false, code: 'method' });
        if (request.headers.has('authorization') || request.headers.has('cookie')) return reply(400, { ok: false, code: 'credentials_not_allowed' });
        if (request.headers.get('content-type') !== 'application/json') return reply(415, { ok: false, code: 'content_type' });
        const length = request.headers.get('content-length');
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) return reply(413, { ok: false, code: 'too_large' });
        if (!request.body) return reply(400, { ok: false, code: 'invalid_request' });
        const reader = request.body.getReader();
        const chunks = [];
        let bytes = 0;
        let timer;
        const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 2000); });
        try {
            while (true) {
                const item = await Promise.race([reader.read(), deadline]);
                if (item === null) { reader.cancel().catch(() => {}); return reply(408, { ok: false, code: 'timeout' }); }
                if (item.done) break;
                bytes += item.value.length;
                if (bytes > MAX_BYTES) { reader.cancel().catch(() => {}); return reply(413, { ok: false, code: 'too_large' }); }
                chunks.push(item.value);
            }
            const data = new Uint8Array(bytes);
            let offset = 0;
            for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
            const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
            if (!value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'nonce,schemaVersion,synthetic' ||
                value.schemaVersion !== 1 || value.synthetic !== 'fitviewer-connectivity-synthetic-v1' ||
                typeof value.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(value.nonce)) return reply(400, { ok: false, code: 'invalid_request' });
            return reply(200, { schemaVersion: 1, ok: true, nonce: value.nonce, receivedAt: new Date().toISOString() });
        } catch (error) { return reply(400, { ok: false, code: 'invalid_request' }); }
        finally { clearTimeout(timer); }
    }
};
