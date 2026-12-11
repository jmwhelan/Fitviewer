// Local TLS proof, including certificate rejection. No public network requests.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), https = require('https');
const app = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { probe } = require(path.join(app, 'report-connectivity'));
const { client } = require(path.join(app, 'report-client'));
const { network } = require(path.join(app, 'report-network'));
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/reporting/fixtures/report-v1.json'),'utf8'));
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
            const input = body ? JSON.parse(body) : {};
            if(mode.startsWith('client')){
                if(mode==='client_timeout')return;
                if(mode==='client_disconnect')return req.socket.destroy();
                res.setHeader('content-type','application/json');
                if(mode==='client_redirect'){res.writeHead(302,{Location:'https://evil.test/'});return res.end();}
                if(mode==='client_large')return res.end('x'.repeat(4097));
                if(mode==='client_503'){res.writeHead(503);return res.end(JSON.stringify({secret:'SECRET'}));}
                if(mode==='client_401'){res.writeHead(401);return res.end(JSON.stringify({password:'SECRET'}));}
                let value;
                if(req.url==='/v1/pairings') {assert.strictEqual(req.headers.authorization,undefined);assert.deepStrictEqual(Object.keys(input).sort(),['credential','proof','schemaVersion']);value={schemaVersion:1,pairingId:'a'.repeat(32),expiresAt:1234567890};}
                else if(req.url==='/v1/pairings/status')value={schemaVersion:1,state:'approved',credentialExpiresAt:1234567890};
                else {assert.strictEqual(req.headers.authorization,mode==='client_anon'?undefined:'Bearer '+'b'.repeat(64));if(req.method==='POST')assert.deepStrictEqual(input,fixture);value={schemaVersion:1,reportId:fixture.reportId,state:'created',issueNumber:123};}
                if(mode==='client_extra')value.secret='SECRET';
                if(mode==='client_wrong_id')value.reportId='f'.repeat(32);
                return res.end(JSON.stringify(value));
            }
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
            const opts = Object.assign({}, options, { port: server.address().port, family: 4, lookup: options.lookup || ((name, lookupOptions, done) => done(null, '127.0.0.1', 4)) });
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
        mode='client_ok';
        const reports=client('https://'+host,{request:transport(true),timeoutMs:250});
        assert.strictEqual((await reports.begin('c'.repeat(64),'b'.repeat(64)).result).pairingId,'a'.repeat(32));
        assert.strictEqual((await reports.pairing('a'.repeat(32),'c'.repeat(64)).result).state,'approved');
        assert.strictEqual((await reports.send(JSON.stringify(fixture),'b'.repeat(64)).result).issueNumber,123);
        assert.strictEqual((await reports.status(fixture.reportId,'b'.repeat(64)).result).issueNumber,123);
        mode='client_anon';
        assert.strictEqual((await reports.send(JSON.stringify(fixture)).result).issueNumber,123);
        assert.strictEqual((await reports.status(fixture.reportId).result).issueNumber,123);
        mode='client_ok';
        const lease=path.join(folder,'uplink.json');fs.writeFileSync(lease,JSON.stringify({dns:['192.168.8.1']}));
        let resolved=0;
        const uplink=client('https://'+host,{request:transport(true),network:()=>network(lease,{resolver:()=>({setServers(servers){assert.deepStrictEqual(servers,['192.168.8.1']);},resolve4(name,done){assert.strictEqual(name,host);resolved++;process.nextTick(()=>done(null,['127.0.0.1']));},cancel(){}})})});
        assert.strictEqual((await uplink.begin('c'.repeat(64),'b'.repeat(64)).result).pairingId,'a'.repeat(32));assert.strictEqual(resolved,1);
        await rejected(client('https://'+host,{request:transport(false)}).status(fixture.reportId,'b'.repeat(64)),'tls_failed');
        for(const pair of [['client_extra','invalid_response'],['client_wrong_id','invalid_response'],['client_redirect','redirect_refused'],['client_large','too_large'],['client_401','enrollment_required'],['client_disconnect','network'],['client_timeout','timeout']]){
            mode=pair[0];await rejected(reports.status(fixture.reportId,'b'.repeat(64)),pair[1]);
        }
        mode='client_503';
        try{await reports.begin('c'.repeat(64),'b'.repeat(64)).result;assert.fail('expected 503');}
        catch(error){assert.strictEqual(error.code,'unavailable');assert.strictEqual(error.httpStatus,503);assert(!/SECRET/.test(error.message));}
        const EventEmitter=require('events');
        const dnsClient=client('https://'+host,{request(){const req=new EventEmitter();req.destroy=()=>{};req.end=()=>process.nextTick(()=>{const error=new Error('SECRET PRIVATE');error.code='ENOTFOUND';req.emit('error',error);});return req;}});
        try{await dnsClient.begin('c'.repeat(64),'b'.repeat(64)).result;assert.fail('expected DNS failure');}
        catch(error){assert.strictEqual(error.code,'network');assert.strictEqual(error.networkCode,'ENOTFOUND');assert(!/SECRET|PRIVATE/.test(error.message));}
        const cancelledReport=reports.status(fixture.reportId,'b'.repeat(64));cancelledReport.cancel();await rejected(cancelledReport,'cancelled');
        console.log('Probe and reporting-client TLS 1.2: trusted certificate, untrusted refusal, deadline, disconnect, cancellation, redirect and response bounds passed on ' + process.version);
    } finally {
        sockets.forEach((socket) => socket.destroy()); await new Promise((resolve) => server.close(resolve));
        fs.readdirSync(folder).forEach((name) => fs.unlinkSync(path.join(folder, name))); fs.rmdirSync(folder);
    }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
