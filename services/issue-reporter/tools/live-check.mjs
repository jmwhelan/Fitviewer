// Owner-operated setup test: one synthetic enrollment, no valid report or GitHub issue.
import {randomBytes} from 'node:crypto';
import https from 'node:https';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {client,endpoint}=require('../../../apps/fitviewer_dashcam/report-client.js');
const origin=endpoint(process.argv[2]);
if(process.argv[3]!==undefined&&process.argv[3]!=='--enabled')throw new Error('invalid_mode');
const enabled=process.argv[3]==='--enabled';
const api=client(origin),proof=randomBytes(32).toString('hex'),credential=randomBytes(32).toString('hex');
const config=fileURLToPath(new URL('../wrangler.toml',import.meta.url));
const wrangler=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
let pairingId;
function execute(sql){
 const result=spawnSync(process.execPath,[wrangler,'d1','execute','DB','--remote','--config',config,'--json','--command',sql],{encoding:'utf8',timeout:30000,maxBuffer:128*1024});
 if(result.status!==0)throw new Error('operator_unavailable');
 let value;try{value=JSON.parse(result.stdout);}catch{throw new Error('operator_response');}
 if(!Array.isArray(value)||!value[0]||!value[0].success||!Array.isArray(value[0].results)||value[0].results.length!==1||value[0].results[0].id!==pairingId)throw new Error('operator_response');
}
function invalidReport(token){
 return new Promise((resolve,reject)=>{
  let done=false,req,res;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(res)res.destroy();if(req)req.destroy();if(error)reject(new Error(error));else resolve(value);};
  const timer=setTimeout(()=>finish('timeout'),20000);
  req=https.request(origin+'/v1/reports',{method:'POST',agent:false,secureProtocol:'TLSv1_2_method',rejectUnauthorized:true,headers:{'content-type':'application/json','content-length':2,...(token?{authorization:'Bearer '+token}:{})}},response=>{
   res=response;res.on('error',()=>finish('network'));res.on('aborted',()=>finish('network'));
   if(!res.socket.authorized||res.socket.getProtocol()!=='TLSv1.2')return finish('tls_failed');
   let bytes=0;const chunks=[];
   res.on('data',chunk=>{bytes+=chunk.length;if(bytes>4096)return finish('response_bounds');chunks.push(chunk);});
   res.on('end',()=>{try{finish(null,{status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch{finish('invalid_response');}});
  });
  req.on('error',()=>finish('network'));req.end('{}'); // Always invalid: cannot create an issue even if enabled.
 });
}
async function denied(task){try{await task;throw new Error('authorization_not_enforced');}catch(error){if(error.code!=='enrollment_required')throw new Error('authorization_not_enforced');}}
try{
 const unauthorized=await invalidReport();if(unauthorized.status!==401||unauthorized.body.code!=='enrollment_required')throw new Error('authorization_not_enforced');
 const start=await api.begin(proof,credential).result;pairingId=start.pairingId;
 if(!/^[a-f0-9]{32}$/.test(pairingId))throw new Error('invalid_pairing');
 if((await api.pairing(pairingId,proof).result).state!=='pending')throw new Error('approval_not_enforced');
 await denied(api.status('0'.repeat(32),credential).result);
 const now=Math.floor(Date.now()/1000);
 execute(`UPDATE pairings SET state='approved',approved_at=${now},credential_expires_at=${now+300} WHERE id='${pairingId}' AND state='pending' AND expires_at>${now} RETURNING id;`);
 if((await api.pairing(pairingId,proof).result).state!=='approved')throw new Error('approval_failed');
 const response=await invalidReport(credential);if(response.status!==(enabled?422:503)||response.body.code!==(enabled?'invalid_report':'reporting_not_ready'))throw new Error('submission_gate_mismatch');
 execute(`UPDATE pairings SET credential_expires_at=0 WHERE id='${pairingId}' RETURNING id;`);
 await denied(api.status('0'.repeat(32),credential).result);
 console.log(JSON.stringify({ok:true,verified:['tls12','unauthorized_refused','pending_refused','owner_approval',enabled?'enabled_with_invalid_report_refused':'submissions_disabled','expired_refused'],validReportsSent:0,issuesCreated:0}));
}catch{
 console.error(JSON.stringify({ok:false,code:'live_check_failed'}));process.exitCode=1;
}finally{
 if(pairingId){try{execute(`UPDATE pairings SET state='revoked' WHERE id='${pairingId}' RETURNING id;`);console.log(JSON.stringify({syntheticCredentialRevoked:true}));}catch{console.error(JSON.stringify({ok:false,code:'synthetic_revocation_needs_owner_attention'}));process.exitCode=1;}}
}
