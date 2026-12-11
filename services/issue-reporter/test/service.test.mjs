import {deliver,reconcile,cleanup} from '../src/delivery.mjs';
import {testEnv,fake} from './helpers.mjs';
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const root=fileURLToPath(new URL('..',import.meta.url));
const fixture=JSON.parse(readFileSync(new URL('../../../docs/reporting/fixtures/report-v1.json',import.meta.url)));
const secret=()=>randomBytes(32).toString('hex'), id=()=>randomBytes(16).toString('hex');
const hash=value=>createHash('sha256').update(value).digest('hex');
let mf,db,migrationStatements;
before(async()=>{
 execFileSync(process.execPath,[root+'/node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--outdir','../../dist/issue-reporter-test'],{cwd:root,stdio:'pipe'});
 mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:readFileSync(root+'/../../dist/issue-reporter-test/worker.js','utf8'),compatibilityDate:'2026-12-04',d1Databases:['DB'],bindings:{REPORTS_ENABLED:'true'}}));
 db=await mf.getD1Database('DB');
 // SQLite's own complete_statement parser respects the semicolons inside triggers.
 migrationStatements=JSON.parse(execFileSync('python3',['-c',
  "import sqlite3,json,sys; s=''; out=[]\nfor line in sys.stdin:\n s+=line\n if sqlite3.complete_statement(s): out.append(s); s=''\nassert not s.strip(); print(json.dumps(out))"],{input:readFileSync(root+'/migrations/0001_enrollment.sql','utf8')+'\n'+readFileSync(root+'/migrations/0002_delivery.sql','utf8')+'\n'+readFileSync(root+'/migrations/0003_anonymous_reports.sql','utf8'),encoding:'utf8'}));
 for(const sql of migrationStatements) await db.prepare(sql).run();
});
after(async()=>{if(mf) await mf.dispose();});
beforeEach(async()=>{await db.batch(['DELETE FROM reports','DELETE FROM pairings','DELETE FROM rate_counters'].map(sql=>db.prepare(sql)));});
async function call(path,body,credential,method) {
 const headers={}; if(body!==undefined) headers['content-type']='application/json'; if(credential) headers.authorization='Bearer '+credential;
 const response=await mf.dispatchFetch('https://report.test'+path,{method:method||(body!==undefined?'POST':'GET'),headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});
 return {status:response.status,body:await response.json(),headers:response.headers};
}
async function enroll(approve=true) {
 const credential=secret(),proof=secret();
 const start=await call('/v1/pairings',{schemaVersion:1,credential,proof}); assert.equal(start.status,201);
 const pairingId=start.body.pairingId;
 if(approve) await db.prepare("UPDATE pairings SET state='approved',credential_expires_at=? WHERE id=?").bind(Math.floor(Date.now()/1000)+3600,pairingId).run();
 return {credential,proof,pairingId};
}
function report(reportId=id(),eventId=id()) { const value=structuredClone(fixture); value.reportId=reportId; value.event.id=eventId; return value; }
test('pairing needs full proof and owner approval; database contains hashes only',async()=>{
 const device=await enroll(false), value={schemaVersion:1,pairingId:device.pairingId,proof:device.proof};
 assert.equal((await call('/v1/pairings/status',value)).body.state,'pending');
 assert.equal((await call('/v1/pairings/status',{...value,proof:secret()})).status,401);
 assert.equal((await call('/v1/reports',report(),device.credential)).status,401);
 const row=await db.prepare('SELECT * FROM pairings').first();
 assert.equal(row.proof_hash,hash(device.proof)); assert.equal(row.credential_hash,hash(device.credential));
 assert(!JSON.stringify(row).includes(device.proof)); assert(!JSON.stringify(row).includes(device.credential));
 await db.prepare("UPDATE pairings SET state='approved',credential_expires_at=? WHERE id=?").bind(Math.floor(Date.now()/1000)+3600,device.pairingId).run();
 assert.equal((await call('/v1/pairings/status',value)).body.state,'approved');
 assert.equal((await call('/v1/reports',report(),device.credential)).status,202);
 await db.prepare("UPDATE pairings SET state='revoked' WHERE id=?").bind(device.pairingId).run();
 assert.equal((await call('/v1/reports',report(),device.credential)).status,401);
 assert.equal((await call('/v1/pairings/status',value)).status,401);
});
test('expired pending and approved credentials fail closed',async()=>{
 const device=await enroll(false);
 await db.prepare('UPDATE pairings SET expires_at=0 WHERE id=?').bind(device.pairingId).run();
 assert.equal((await call('/v1/pairings/status',{schemaVersion:1,pairingId:device.pairingId,proof:device.proof})).status,401);
 await db.prepare("UPDATE pairings SET state='approved',credential_expires_at=0 WHERE id=?").bind(device.pairingId).run();
 assert.equal((await call('/v1/reports',report(),device.credential)).status,401);
});
test('concurrent duplicate reports reserve one row; changed payload/ID/event conflict',async()=>{
 const {credential}=await enroll(),value=report();
 const replies=await Promise.all(Array.from({length:12},()=>call('/v1/reports',value,credential)));
 assert(replies.every(r=>r.status===202));
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,1);
 assert.equal((await call('/v1/reports',{...value,helperVersion:'0.4.10'},credential)).status,409);
 assert.equal((await call('/v1/reports',{...value,reportId:id()},credential)).status,409);
 const row=await db.prepare('SELECT * FROM reports').first(); assert.equal(row.state,'reserved');
 assert.equal(row.payload_hash,hash(JSON.stringify(JSON.parse(row.body))));
});
test('status is scoped to approved installation and never leaks report contents',async()=>{
 const a=await enroll(),b=await enroll(),value=report(); await call('/v1/reports',value,a.credential);
 assert.equal((await call('/v1/reports/'+value.reportId,undefined,b.credential)).status,404);
 const own=await call('/v1/reports/'+value.reportId,undefined,a.credential);
 assert.deepEqual(own.body,{schemaVersion:1,reportId:value.reportId,state:'reserved'});
 assert.equal(own.headers.get('cache-control'),'no-store');
 assert.equal((await call('/v1/reports',value,b.credential)).status,409);
});
test('concurrent device quota admits exactly five reservations',async()=>{
 const {credential}=await enroll(); const replies=await Promise.all(Array.from({length:12},()=>call('/v1/reports',report(),credential)));
 assert.equal(replies.filter(r=>r.status===202).length,5); assert.equal(replies.filter(r=>r.status===429).length,7);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,5);
});
test('global quota admits exactly twenty reservations across installations',async()=>{
 const devices=[]; for(let i=0;i<5;i++) devices.push(await enroll());
 const replies=await Promise.all(devices.flatMap(d=>Array.from({length:5},()=>call('/v1/reports',report(),d.credential))));
 assert.equal(replies.filter(r=>r.status===202).length,20); assert.equal(replies.filter(r=>r.status===429).length,5);
});
test('strict validation rejects sensitive fields, oversized bodies, wrong methods and paths',async()=>{
 const {credential}=await enroll();
 assert.equal((await call('/v1/reports',{...report(),password:'never echo this'},credential)).status,422);
 const value=report(); value.event.path='/private/clip.mov';
 assert.equal((await call('/v1/reports',value,credential)).status,422);
 assert.equal((await call('/v1/reports',{padding:'x'.repeat(17000)},credential)).status,413);
 assert.equal((await call('/v1/pairings',{schemaVersion:1,proof:secret(),credential:secret(),extra:1})).status,422);
 assert.equal((await call('/v1/pairings',undefined,undefined,'GET')).status,405);
 assert.equal((await call('/unknown',undefined)).status,404);
 assert.equal((await call('/v1/reports?token=secret',report(),credential)).status,400);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,0);
});
test('pairing starts have an atomic global per-minute cap',async()=>{
 const replies=await Promise.all(Array.from({length:20},()=>call('/v1/pairings',{schemaVersion:1,credential:secret(),proof:secret()})));
 assert.equal(replies.filter(r=>r.status===201).length,10); assert.equal(replies.filter(r=>r.status===429).length,10);
});

test('parallel delivery claims once; lost response reconciles without a second POST',async()=>{
 const device=await enroll(),value=report(),now=Math.floor(Date.now()/1000);await call('/v1/reports',value,device.credential);
 const f=fake({lostResponse:true}),options={fetch:f.fetch};
 await Promise.all(Array.from({length:8},()=>deliver(db,testEnv,value.reportId,device.pairingId,now,options)));
 assert.equal(f.creates,1);
 let row=await db.prepare('SELECT * FROM reports WHERE id=?').bind(value.reportId).first();assert.equal(row.state,'uncertain');
 row=await reconcile(db,testEnv,row,now+31,options);assert.equal(row.state,'created');assert.equal(row.issue_number,37);assert.equal(f.creates,1);
 assert.equal((await db.prepare('SELECT body FROM reports WHERE id=?').bind(value.reportId).first()).body,null);
});
test('lost result persistence stays in_flight, survives new client and reconciles',async()=>{
 const device=await enroll(),value=report(),now=Math.floor(Date.now()/1000);await call('/v1/reports',value,device.credential);
 const f=fake(),options={fetch:f.fetch};
 const failing={prepare(sql){if(sql.startsWith("UPDATE reports SET state='created'"))return {bind(){return {run(){throw new Error('simulated storage failure')}}}};return db.prepare(sql);}};
 await assert.rejects(deliver(failing,testEnv,value.reportId,device.pairingId,now,options));
 let row=await db.prepare('SELECT * FROM reports WHERE id=?').bind(value.reportId).first();assert.equal(row.state,'in_flight');
 await deliver(db,testEnv,value.reportId,device.pairingId,now+31,{fetch:f.fetch});assert.equal(f.creates,1);
 row=await reconcile(db,testEnv,row,now+31,{fetch:f.fetch});assert.equal(row.state,'created');assert.equal(f.creates,1);
});
test('definitive rejection and missing reconciliation require review, never blind retry',async()=>{
 const device=await enroll(),value=report(),now=Math.floor(Date.now()/1000);await call('/v1/reports',value,device.credential);
 const f=fake({createStatus:422});await deliver(db,testEnv,value.reportId,device.pairingId,now,{fetch:f.fetch});
 let row=await db.prepare('SELECT * FROM reports WHERE id=?').bind(value.reportId).first();assert.equal(row.state,'needs_review');
 await deliver(db,testEnv,value.reportId,device.pairingId,now+31,{fetch:f.fetch});assert.equal(f.creates,1);
 await db.prepare("UPDATE reports SET state='uncertain',updated_at=? WHERE id=?").bind(now,value.reportId).run();
 row=await db.prepare('SELECT * FROM reports WHERE id=?').bind(value.reportId).first();
 const missing=fake();row=await reconcile(db,testEnv,row,now+31,{fetch:missing.fetch});assert.equal(row.state,'needs_review');assert.equal(missing.creates,0);
});
test('bounded cleanup removes stale private bodies but preserves duplicate/outcome metadata',async()=>{
 const device=await enroll(),value=report(),now=Math.floor(Date.now()/1000);await call('/v1/reports',value,device.credential);
 await db.prepare("UPDATE reports SET state='uncertain',created_at=? WHERE id=?").bind(now-8*86400,value.reportId).run();
 await cleanup(db,now);const row=await db.prepare('SELECT * FROM reports WHERE id=?').bind(value.reportId).first();
 assert.equal(row.body,null);assert.equal(row.state,'needs_review');assert.equal(row.id,value.reportId);assert(row.payload_hash);
});

test('configured Worker anonymous-to-issue HTTP flow uses mocked GitHub and suppresses duplicate POSTs',async()=>{
 const f=fake();
 const local=new Miniflare(convertV4MiniflareOptions({modules:true,script:readFileSync(root+'/../../dist/issue-reporter-test/worker.js','utf8'),compatibilityDate:'2026-12-04',d1Databases:['DB'],bindings:{...testEnv,REPORTS_ENABLED:'true'},
  outboundService:async request=>f.fetch(request.url,{method:request.method,redirect:'manual',headers:{Authorization:request.headers.get('authorization'),'X-GitHub-Api-Version':request.headers.get('x-github-api-version')},body:request.method==='POST'?await request.text():undefined})}));
 try{
  const database=await local.getD1Database('DB');for(const sql of migrationStatements)await database.prepare(sql).run();
  const send=async(path,body,token)=>{const response=await local.dispatchFetch('https://report.test'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};};
  assert.equal((await database.prepare('SELECT COUNT(*) AS n FROM pairings').first()).n,0);
  const value=report();let result=await send('/v1/reports',value);assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.state,'created');assert.equal(result.body.issueNumber,37);
  result=await send('/v1/reports',value);assert.equal(result.status,200);assert.equal(f.creates,1);
  assert.deepEqual((await send('/v1/reports/'+value.reportId)).body,{schemaVersion:1,reportId:value.reportId,state:'created',issueNumber:37});
  assert.equal((await send('/v1/setup/check')).status,404);
  assert.equal((await database.prepare('SELECT body FROM reports').first()).body,null);
 }finally{await local.dispose();}
});

test('live acceptance gate admits only exact installation, report ID and canonical hash; all others stay disabled',async()=>{
 const value=report(),credential=secret(),other=secret(),installation='d'.repeat(32),f=fake();
 const local=new Miniflare(convertV4MiniflareOptions({modules:true,script:readFileSync(root+'/../../dist/issue-reporter-test/worker.js','utf8'),compatibilityDate:'2026-12-04',d1Databases:['DB'],bindings:{...testEnv,REPORTS_ENABLED:'false',SETUP_REPORT_ID:value.reportId,SETUP_INSTALLATION_ID:installation,SETUP_PAYLOAD_SHA256:hash(JSON.stringify(value))},
  outboundService:async request=>f.fetch(request.url,{method:request.method,redirect:'manual',headers:{Authorization:request.headers.get('authorization'),'X-GitHub-Api-Version':request.headers.get('x-github-api-version')},body:request.method==='POST'?await request.text():undefined})}));
 try{
  const database=await local.getD1Database('DB');for(const sql of migrationStatements)await database.prepare(sql).run();const now=Math.floor(Date.now()/1000);
  for(const [id,token]of [[installation,credential],['e'.repeat(32),other]])await database.prepare("INSERT INTO pairings(id,proof_hash,credential_hash,created_at,expires_at,state,credential_expires_at) VALUES(?,?,?,?,?,'approved',?)").bind(id,hash(secret()),hash(token),now,now+600,now+600).run();
  const send=async(path,body,token)=>{const response=await local.dispatchFetch('https://report.test'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};};
  assert.equal((await send('/v1/reports',{...value,reportId:id()},credential)).status,503);
  assert.equal((await send('/v1/reports',{...value,helperVersion:'0.4.10'},credential)).status,503);
  assert.equal((await send('/v1/reports',value,other)).status,503);
  assert.equal((await send('/v1/setup/check',undefined,other)).status,404);
  assert.equal((await send('/v1/setup/check',undefined,credential)).body.tokenCache,'cold');
  assert.equal((await send('/v1/setup/check',undefined,credential)).body.tokenCache,'warm');assert.equal(f.creates,0);
  assert.equal((await send('/v1/reports',value,credential)).status,200);
  assert.equal((await send('/v1/reports',value,credential)).status,200);assert.equal(f.creates,1);assert(f.issues[0].title.startsWith('[SYNTHETIC SETUP TEST]'));
  assert.equal((await database.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,1);
 }finally{await local.dispose();}
});

test('anonymous submissions need no pairing, remain idempotent and expose only minimal status',async()=>{
 const value=report();const replies=await Promise.all(Array.from({length:12},()=>call('/v1/reports',value)));
 assert(replies.every(r=>r.status===202));assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,1);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM pairings').first()).n,0);
 assert.equal((await db.prepare('SELECT installation_id FROM reports').first()).installation_id,'anonymous');
 assert.deepEqual((await call('/v1/reports/'+value.reportId)).body,{schemaVersion:1,reportId:value.reportId,state:'reserved'});
 assert.equal((await call('/v1/reports',{...value,helperVersion:'0.4.10'})).status,409);
 assert.equal((await call('/v1/reports',{...value,reportId:id()})).status,409);
 assert.equal((await call('/v1/reports',{})).status,422);
 assert.equal((await call('/v1/setup/check')).status,404);
});
test('anonymous global quota admits twenty reports without a device identity',async()=>{
 const replies=await Promise.all(Array.from({length:25},()=>call('/v1/reports',report())));
 assert.equal(replies.filter(r=>r.status===202).length,20);assert.equal(replies.filter(r=>r.status===429).length,5);
});
test('anonymous transition preserves legacy report IDs and blocks cross-mode event duplicates',async()=>{
 const device=await enroll(),value=report();await call('/v1/reports',value,device.credential);
 assert.equal((await call('/v1/reports',value)).status,202);
 assert.equal((await call('/v1/reports',{...value,reportId:id()})).status,409);
 assert.deepEqual((await call('/v1/reports/'+value.reportId)).body,{schemaVersion:1,reportId:value.reportId,state:'reserved'});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM reports').first()).n,1);
});

test('SQL migration preserves existing reports, bodies, outcomes and tombstones',()=>{
 const script=`import sqlite3,json,sys
m=json.load(sys.stdin); c=sqlite3.connect(':memory:'); c.execute('PRAGMA foreign_keys=ON')
c.executescript(m[0]); c.executescript(m[1])
c.execute("INSERT INTO pairings(id,proof_hash,credential_hash,created_at,expires_at,state,credential_expires_at) VALUES(?,?,?,?,?,'approved',?)",('a'*32,'b'*64,'c'*64,100,700,10000))
for i,state in enumerate(['reserved','in_flight','uncertain','created','needs_review']):
 c.execute("INSERT INTO reports(id,installation_id,event_id,payload_hash,body,created_at,state,issue_number,updated_at,failure_code) VALUES(?,?,?,?,?,?,?,?,?,?)",(str(i)*32,'a'*32,str(i+1)*32,'d'*64,None if state=='created' else 'preserved body',100,state,37 if state=='created' else None,200,'preserved_code'))
c.commit(); before=c.execute('SELECT * FROM reports ORDER BY id').fetchall()
c.executescript(m[2]); assert before==c.execute('SELECT * FROM reports ORDER BY id').fetchall(); assert not c.execute('PRAGMA foreign_key_check').fetchall()
c.execute("INSERT INTO reports(id,installation_id,event_id,payload_hash,body,created_at,state) VALUES(?,?,?,?,?,?,?)",('e'*32,'anonymous','f'*32,'d'*64,'anonymous body',300,'reserved'))
assert c.execute('SELECT COUNT(*) FROM pairings').fetchone()[0]==1
print('Legacy rows preserved and anonymous insertion needs no pairing')`;
 const output=execFileSync('python3',['-c',script],{input:JSON.stringify(['0001_enrollment.sql','0002_delivery.sql','0003_anonymous_reports.sql'].map(name=>readFileSync(root+'/migrations/'+name,'utf8'))),encoding:'utf8'});assert(output.includes('Legacy rows preserved'));
});

test('anonymous playback failure accepts bounded frame/playhead/cache measurements only',async()=>{
 const value=report();Object.assign(value.event,{stage:'worker',detail:'playback_stalled',decodedFrames:2,shownFrames:1,positionMs:9000,presentedMs:0,bufferedBytes:2097152,releasedBytes:0});
 assert.equal((await call('/v1/reports',value)).status,202);
 const row=await db.prepare('SELECT body FROM reports WHERE id=?').bind(value.reportId).first();assert.equal(JSON.parse(row.body).event.shownFrames,1);
 const invalid=report();invalid.event.shownFrames=36001;assert.equal((await call('/v1/reports',invalid)).status,422);
});
