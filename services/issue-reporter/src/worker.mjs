import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
import {deliver,reconcile,cleanup,setupCheck} from './delivery.mjs';
import {acceptance} from './acceptance.mjs';
const HEX32 = /^[a-f0-9]{32}$/, SECRET = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
class Refusal extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
function refuse(status, code) { throw new Refusal(status, code); }
function reply(status, value) {
    return new Response(JSON.stringify(value), { status, headers: {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', ...(status === 429 ? { 'retry-after': '60' } : {}) } });
}
async function digest(text) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))), x => x.toString(16).padStart(2,'0')).join('');
}
function randomId() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2,'0')).join(''); }
async function read(request, max) {
    if (request.headers.get('content-type') !== 'application/json' || request.headers.has('content-encoding')) refuse(415,'content_type');
    const length = request.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length)>max)) refuse(413,'too_large');
    if (!request.body) refuse(422,'invalid_body');
    const reader = request.body.getReader(), chunks=[];
    let timer, size=0;
    const timeout = new Promise(resolve => { timer=setTimeout(()=>resolve(null),2000); });
    try {
        while (true) {
            const item=await Promise.race([reader.read(),timeout]);
            if (!item) refuse(408,'timeout');
            if (item.done) break;
            size+=item.value.length;
            if (size>max) refuse(413,'too_large');
            chunks.push(item.value);
        }
        const bytes=new Uint8Array(size); let offset=0;
        for(const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
        try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch { refuse(422,'invalid_body'); }
    } finally { clearTimeout(timer); reader.cancel().catch(()=>{}); }
}
async function json(request, keys) {
    let value;
    try { value=JSON.parse(await read(request,1024)); } catch(error) { if(error instanceof Refusal) throw error; refuse(422,'invalid_body'); }
    if(!value || Array.isArray(value) || Object.keys(value).sort().join(',')!==keys.slice().sort().join(',')) refuse(422,'invalid_body');
    return value;
}
async function throttle(db, kind, now, limit) {
    // A single guarded UPSERT is atomic; no check-then-increment race.
    const bucket=kind+':'+Math.floor(now/60);
    const row=await db.prepare('INSERT INTO rate_counters(bucket,count,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<? RETURNING count')
        .bind(bucket,now+120,limit).first();
    if(!row) refuse(429,'rate_limited');
}
async function auth(request,db,now) {
    const match=/^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization')||'');
    if(!match) refuse(401,'enrollment_required');
    const row=await db.prepare("SELECT id FROM pairings WHERE credential_hash=? AND state='approved' AND credential_expires_at>?")
        .bind(await digest(match[1]),now).first();
    if(!row) refuse(401,'enrollment_required');
    return row.id;
}
function result(row) {
    // Public report response never includes payload, installation/event IDs or credentials.
    return {schemaVersion:1,reportId:row.id,state:row.state,...(row.state==='created'&&Number.isSafeInteger(row.issue_number)&&row.issue_number>0 ? {issueNumber:row.issue_number}: {})};
}
async function handle(request,env) {
    const url=new URL(request.url), now=Math.floor(Date.now()/1000), db=env.DB;
    if(url.protocol!=='https:' || url.search || request.headers.has('cookie')) refuse(400,'invalid_request');
    if(!db) refuse(503,'unavailable');
    const pairing=url.pathname==='/v1/pairings', poll=url.pathname==='/v1/pairings/status', submit=url.pathname==='/v1/reports';
    const setup=url.pathname==='/v1/setup/check';
    const status=/^\/v1\/reports\/([a-f0-9]{32})$/.exec(url.pathname);
    if(!pairing&&!poll&&!submit&&!status&&!setup) refuse(404,'not_found');
    if(request.method!==((status||setup)?'GET':'POST')) refuse(405,'method');
    // Fixed global per-minute caps; no IP, device or camera identifiers collected.
    await throttle(db,'requests',now,40);
    if(pairing) {
        if(request.headers.has('authorization')) refuse(400,'invalid_request');
        await throttle(db,'pairings',now,10);
        const value=await json(request,['schemaVersion','proof','credential']);
        if(value.schemaVersion!==1 || typeof value.proof!=='string' || typeof value.credential!=='string' || !SECRET.test(value.proof) || !SECRET.test(value.credential) || value.proof===value.credential) refuse(422,'invalid_body');
        const id=randomId();
        await db.prepare('INSERT INTO pairings(id,proof_hash,credential_hash,created_at,expires_at) VALUES(?,?,?,?,?)')
            .bind(id,await digest(value.proof),await digest(value.credential),now,now+600).run();
        return reply(201,{schemaVersion:1,pairingId:id,expiresAt:now+600});
    }
    if(poll) {
        if(request.headers.has('authorization')) refuse(400,'invalid_request');
        const value=await json(request,['schemaVersion','pairingId','proof']);
        if(value.schemaVersion!==1 || typeof value.pairingId!=='string' || typeof value.proof!=='string' || !HEX32.test(value.pairingId) || !SECRET.test(value.proof)) refuse(422,'invalid_body');
        const row=await db.prepare('SELECT state,expires_at,credential_expires_at FROM pairings WHERE id=? AND proof_hash=?').bind(value.pairingId,await digest(value.proof)).first();
        if(!row) refuse(401,'invalid_pairing');
        if(row.state==='revoked' || (row.state==='pending'&&row.expires_at<=now) || (row.state==='approved'&&row.credential_expires_at<=now)) refuse(401,'invalid_pairing');
        return reply(200,{schemaVersion:1,state:row.state,...(row.state==='approved'?{credentialExpiresAt:row.credential_expires_at}:{})});
    }
    // Anonymous is the normal path. Legacy bearer support keeps older clients
    // and the operator-only setup tooling working during upgrades.
    const anonymous=!request.headers.has('authorization');
    const installation=anonymous?'anonymous':await auth(request,db,now);
    if(setup){
        if(anonymous||!acceptance(env,installation))refuse(404,'not_found');
        await throttle(db,'setup',now,10);
        try{return reply(200,await setupCheck(env));}catch{refuse(503,'github_not_ready');}
    }
    if(status) {
        // Public status returns only outcome/issue number for a supplied ID.
        // It never exposes the report body, event, installation or credentials.
        let row=anonymous?await db.prepare('SELECT * FROM reports WHERE id=?').bind(status[1]).first():
            await db.prepare('SELECT * FROM reports WHERE id=? AND installation_id=?').bind(status[1],installation).first();
        if(!row) refuse(404,'not_found');
        row=await reconcile(db,env,row,now);
        return reply(200,result(row));
    }
    const setupAllowed=acceptance(env,installation);
    if(env.REPORTS_ENABLED!=='true'&&!setupAllowed) refuse(503,'reporting_not_ready');
    let report, body;
    try { report=contract.parse(await read(request,contract.MAX_BYTES)); body=JSON.stringify(report); contract.format(report); }
    catch(error) { if(error instanceof Refusal) throw error; refuse(422,'invalid_report'); }
    const hash=await digest(body);
    if(setupAllowed&&(report.reportId!==env.SETUP_REPORT_ID||hash!==env.SETUP_PAYLOAD_SHA256))refuse(503,'reporting_not_ready');
    // A transactional unique ID/event reservation prevents concurrent duplicates. No GitHub call in Phase 2.
    const existing=()=>db.prepare('SELECT id,installation_id,event_id,payload_hash,state,issue_number FROM reports WHERE id=? OR event_id=?')
        .bind(report.reportId,report.event.id).all();
    const respond=async rows=> {
        if(rows.length!==1 || (!anonymous&&rows[0].installation_id!==installation) || rows[0].id!==report.reportId || rows[0].payload_hash!==hash) refuse(409,'report_conflict');
        const owner=rows[0].installation_id;
        await deliver(db,env,report.reportId,owner,now);
        const latest=await db.prepare('SELECT id,state,issue_number FROM reports WHERE id=? AND installation_id=?').bind(report.reportId,owner).first();
        return reply(latest.state==='created'?200:202,result(latest));
    };
    const prior=await existing();
    if(prior.results.length) return respond(prior.results);
    try {
        await db.prepare("INSERT INTO reports(id,installation_id,event_id,payload_hash,body,created_at,state) VALUES(?,?,?,?,?,?,'reserved')")
            .bind(report.reportId,installation,report.event.id,hash,body,now).run();
    } catch(error) {
        const prior=await existing();
        if(prior.results.length) return respond(prior.results);
        throw error;
    }
    return respond([{id:report.reportId,installation_id:installation,payload_hash:hash}]);
}
export default {
    async scheduled(event,env) { await cleanup(env.DB,Math.floor(Date.now()/1000)); },
    async fetch(request,env) {
        try { return await handle(request,env); }
        catch(error) {
            if(error instanceof Refusal) return reply(error.status,{ok:false,code:error.code});
            const message=String(error.message||'');
            if(/pairing_limit|report_limit/.test(message)) return reply(429,{ok:false,code:'rate_limited'});
            if(/not_authorized/.test(message)) return reply(401,{ok:false,code:'enrollment_required'});
            // No request, SQL error, header, credential or report content is logged/echoed.
            return reply(503,{ok:false,code:'unavailable'});
        }
    }
};
