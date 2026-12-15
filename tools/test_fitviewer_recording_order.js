"use strict";
const assert = require('assert'), http = require('http'), path = require('path');
const source = path.resolve(process.argv[2] || 'apps/fitviewer_dashcam');
const { newestFirst, stamp } = require(path.join(source,'recording-order'));
const { clean } = require(path.join(source,'recording-cache'));
const { createCamera } = require(path.join(source,'camera'));
const clip = (name,time) => ({path:'/CARDV/Movie/'+name+'.mp4',time:time || null,size:1});
async function main() {
    const rows=[clip('old','2026/12/05 12:00:00'),clip('unknown'),clip('new','2026-12-07T12:00:00Z'),clip('20261206_123456'),clip('bad','2026/02/30 12:00:00')];
    assert.deepStrictEqual(newestFirst(rows).map(r=>r.path),[rows[2],rows[3],rows[0],rows[1],rows[4]].map(r=>r.path));
    assert.deepStrictEqual(clean(rows),newestFirst(rows));
    assert.strictEqual(rows[0].path,'/CARDV/Movie/old.mp4','sorting does not mutate source');
    assert.strictEqual(stamp('2026/02/30 12:00:00',false),null);
    assert.strictEqual(stamp('2026-12-07T13:00:00+01:00',false),stamp('2026-12-07T12:00:00Z',false));
    assert.deepStrictEqual(newestFirst([rows[1],rows[4]]),[rows[1],rows[4]],'unknown dates retain stable order on Node8');
    for (const name of ['2026_1214_160001_001','2026-12-14_16-00-01','20261214160001'])
        assert.strictEqual(stamp(name,true),stamp('2026/12/14 16:00:01',false));
    assert.strictEqual(stamp('2026_0230_160000_001',true),null);
    const equal='2026/12/14 00:00:00', tie=[clip('2026_1214_150000_001',equal),clip('unknown',equal),clip('2026_1214_160000_001',equal)];
    assert.deepStrictEqual(newestFirst(tie).map(r=>r.path),[tie[2],tie[0],tie[1]].map(r=>r.path));
    let requests=0, handler;
    const sockets=new Set();
    const xml='<LIST><ALLFile><File><FPATH>A:\\CARDV\\Movie\\test.mp4</FPATH><SIZE>1</SIZE><TIME>2026/12/07 12:00:00</TIME></File></ALLFile></LIST>';
    const server=http.createServer((req,res)=>{requests++;assert.strictEqual(req.headers['cache-control'],'no-cache, no-store');assert.strictEqual(req.headers.pragma,'no-cache');handler(req,res);});
    server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const camera=createCamera({host:'127.0.0.1',port:server.address().port,timeoutMs:30});
    try {
        handler=(req,res)=>{if(requests>=3)res.end(xml);};
        assert.strictEqual((await camera.listRecordings().result).length,1);
        assert.strictEqual(requests,3,'two timeouts then third attempt succeeds');
        requests=0;handler=(req,res)=>res.end('malformed');
        await assertReject(camera.listRecordings(),'xml'); assert.strictEqual(requests,1);
        requests=0;handler=()=>{};
        await assertReject(camera.listRecordings(),'timeout'); assert.strictEqual(requests,3,'retry exhaustion bounded');
        requests=0;
        const request=camera.listRecordings(); setTimeout(()=>request.cancel(),5);
        await assertReject(request,'cancelled'); await new Promise(r=>setTimeout(r,100));
        assert.strictEqual(requests,1,'cancel prevents later attempts');
    } finally { sockets.forEach(s=>s.destroy());await new Promise(r=>server.close(r)); }
    console.log('Newest-first fresh/cache ordering, filename fallback, invalid dates, stable ties and bounded/cancelled list retries passed on '+process.version);
}
async function assertReject(request,code) { try {await request.result;assert.fail('expected '+code);} catch(error){assert.strictEqual(error.code,code);} }
main().catch(e=>{console.error(e);process.exitCode=1;});
