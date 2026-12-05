// Owner-operated, one-report acceptance workflow. Session credentials never printed.
import {readFileSync,writeFileSync,mkdirSync,existsSync,chmodSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import https from 'node:https';
import {createRequire} from 'node:module';
import {issueTemplate} from '../src/acceptance.mjs';
const require=createRequire(import.meta.url),contract=require('../../../apps/fitviewer_dashcam/report-contract.js');
const {client,endpoint}=require('../../../apps/fitviewer_dashcam/report-client.js');
const [mode,filename,originInput]=process.argv.slice(2),origin=endpoint(originInput),file=resolve(filename),api=client(origin);
const config=fileURLToPath(new URL('../wrangler.toml',import.meta.url)),wrangler=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
const id=()=>randomBytes(16).toString('hex'),secret=()=>randomBytes(32).toString('hex');
const save=value=>{writeFileSync(file,JSON.stringify(value),{mode:0o600});chmodSync(file,0o600);};
function command(args){const result=spawnSync(process.execPath,[wrangler,...args,'--config',config],{encoding:'utf8',timeout:60000,maxBuffer:512*1024});if(result.status!==0)throw new Error('operator_command_failed');return result.stdout;}
function sql(statement){const value=JSON.parse(command(['d1','execute','DB','--remote','--json','--command',statement]));if(!value[0]||!value[0].success)throw new Error('operator_response');return value[0].results;}
function request(path,credential){return new Promise((resolve,reject)=>{
 let req,res,done=false;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(res)res.destroy();if(req)req.destroy();if(error)reject(new Error(error));else resolve(value);};const timer=setTimeout(()=>finish('timeout'),20000);
 req=https.request(origin+path,{method:'GET',agent:false,secureProtocol:'TLSv1_2_method',rejectUnauthorized:true,headers:{Accept:'application/json',Authorization:'Bearer '+credential}},response=>{
  res=response;res.on('error',()=>finish('network'));res.on('aborted',()=>finish('network'));if(!res.socket.authorized||res.socket.getProtocol()!=='TLSv1.2')return finish('tls_failed');let size=0;const chunks=[];
  res.on('data',chunk=>{size+=chunk.length;if(size>4096)return finish('response_bounds');chunks.push(chunk);});res.on('end',()=>{try{finish(null,{status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch{finish('invalid_response');}});
 });req.on('error',()=>finish('network'));req.end();
});}
async function main(){
 if(!/^REPORTS_ENABLED = "false"$/m.test(readFileSync(config,'utf8')))throw new Error('general_submissions_must_stay_disabled');
 if(mode==='init'){
  if(existsSync(file))throw new Error('session_exists');mkdirSync(dirname(file),{recursive:true,mode:0o700});chmodSync(dirname(file),0o700);
  const report=contract.normalize({schemaVersion:1,reportId:id(),appVersion:'0.4.11',helperVersion:'unknown',event:{time:'2026-12-04T12:00:00.000Z',elapsedMs:15000,code:'media_failed',level:'error',id:id(),appVersion:'0.4.11',mode:'live'},context:[]});
  const json=JSON.stringify(report),hash=createHash('sha256').update(json).digest('hex'),value={origin,report,json,hash,proof:secret(),credential:secret(),pairingId:null,stage:'prepared',issueNumber:null};save(value);
  const preview=issueTemplate(report,{SETUP_REPORT_ID:report.reportId},contract);writeFileSync(file+'.preview.md',preview.title+'\n\n'+preview.body+'\n',{mode:0o600});console.log(JSON.stringify({stage:'prepared',reportId:report.reportId,preview:file+'.preview.md',title:preview.title}));return;
 }
 const value=JSON.parse(readFileSync(file,'utf8'));if(value.origin!==origin||JSON.stringify(contract.parse(value.json))!==value.json||JSON.stringify(value.report)!==value.json||createHash('sha256').update(value.json).digest('hex')!==value.hash||(value.pairingId!==null&&!/^[a-f0-9]{32}$/.test(value.pairingId)))throw new Error('invalid_session');
 if(mode==='enroll'){
  if(value.pairingId)throw new Error('already_enrolled');const start=await api.begin(value.proof,value.credential).result;value.pairingId=start.pairingId;save(value);
  const now=Math.floor(Date.now()/1000);const rows=sql(`UPDATE pairings SET state='approved',approved_at=${now},credential_expires_at=${now+900} WHERE id='${value.pairingId}' AND state='pending' AND expires_at>${now} RETURNING id;`);if(rows.length!==1)throw new Error('approval_failed');value.stage='approved';save(value);console.log(JSON.stringify({stage:'approved',pairingId:value.pairingId,reportId:value.report.reportId,payloadHash:value.hash}));
 }else if(mode==='window'){
  if(value.stage!=='approved')throw new Error('approval_required');
  const output=command(['deploy','--var','SETUP_REPORT_ID:'+value.report.reportId,'--var','SETUP_INSTALLATION_ID:'+value.pairingId,'--var','SETUP_PAYLOAD_SHA256:'+value.hash]);value.windowOpen=true;value.version=(/Current Version ID: ([a-f0-9-]+)/.exec(output)||[])[1];save(value);console.log(JSON.stringify({stage:'test_window',version:value.version,generalSubmissionsEnabled:false}));
 }else if(mode==='probe'){
  for(let i=0;i<4;i++){const result=await request('/v1/setup/check',value.credential);if(result.status!==200||result.body.githubReady!==true||!['cold','warm'].includes(result.body.tokenCache))throw new Error('github_probe_failed');console.log(JSON.stringify({probe:i+1,...result.body}));}
 }else if(mode==='send'||mode==='retry'){
  if(!value.windowOpen||!value.credential)throw new Error('test_window_required');if(mode==='send'&&value.stage!=='approved')throw new Error('send_already_attempted');if(mode==='retry'&&!['sending','uncertain','created'].includes(value.stage))throw new Error('nothing_to_retry');
  value.stage='sending';save(value);
  try{const result=await api.send(value.json,value.credential).result;value.stage=result.state==='created'?'created':'uncertain';if(result.issueNumber)value.issueNumber=result.issueNumber;save(value);console.log(JSON.stringify(result));}catch(error){value.stage='uncertain';save(value);throw error;}
 }else if(mode==='status'){
  const result=await api.status(value.report.reportId,value.credential).result;if(result.state==='created'){value.stage='created';value.issueNumber=result.issueNumber;save(value);}console.log(JSON.stringify(result));
 }else if(mode==='verify'){
  if(!Number.isSafeInteger(value.issueNumber))throw new Error('issue_number_unconfirmed');
  const result=spawnSync('gh',['api','repos/jmwhelan/Fitviewer/issues/'+value.issueNumber],{encoding:'utf8',maxBuffer:256*1024});if(result.status!==0)throw new Error('issue_read_failed');const issue=JSON.parse(result.stdout),expected=issueTemplate(value.report,{SETUP_REPORT_ID:value.report.reportId},contract);
  if(issue.title!==expected.title||issue.body!==expected.body||issue.user.id!==365023255||issue.html_url!=='https://github.com/jmwhelan/Fitviewer/issues/'+value.issueNumber)throw new Error('issue_mismatch');
  const rows=sql(`SELECT id,state,issue_number,body IS NULL AS body_removed FROM reports WHERE id='${value.report.reportId}';`);if(rows.length!==1||rows[0].state!=='created'||rows[0].issue_number!==value.issueNumber||rows[0].body_removed!==1)throw new Error('reservation_mismatch');
  console.log(JSON.stringify({verified:true,issue:issue.html_url,author:issue.user.login,title:issue.title,approvedBodyUnchanged:true,privateBodyRemoved:true}));
 }else if(mode==='cleanup'){
  command(['deploy']);value.windowOpen=false;save(value);if(value.pairingId){const rows=sql(`UPDATE pairings SET state='revoked' WHERE id='${value.pairingId}' RETURNING id;`);if(rows.length!==1)throw new Error('revocation_failed');}value.credential=null;value.proof=null;value.stage='closed';save(value);console.log(JSON.stringify({testWindowRemoved:true,syntheticCredentialRevoked:true,generalSubmissionsEnabled:false}));
 }else throw new Error('invalid_mode');
}
main().catch(error=>{const allowed=['session_exists','send_already_attempted','approval_required','already_enrolled','github_probe_failed','issue_mismatch','reservation_mismatch','revocation_failed'];console.error(JSON.stringify({ok:false,code:allowed.includes(error.message)?error.message:'acceptance_step_failed'}));process.exitCode=1;});
