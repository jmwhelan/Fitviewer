import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
import {configured,github} from './github.mjs';
// Cache only a single environment/client per isolate; no installation tokens in D1 or responses.
let environment,client,generation=0,checks=0;
function remote(env,options){if(options)return github(env,options);if(!environment||['GITHUB_APP_ID','GITHUB_INSTALLATION_ID','GITHUB_REPOSITORY_ID','GITHUB_BOT_ID','GITHUB_PRIVATE_KEY','SETUP_REPORT_ID'].some(k=>environment[k]!==env[k])){generation++;environment={};for(const k of ['GITHUB_APP_ID','GITHUB_INSTALLATION_ID','GITHUB_REPOSITORY_ID','GITHUB_BOT_ID','GITHUB_PRIVATE_KEY','SETUP_REPORT_ID'])environment[k]=env[k];client=github(env);}return client;}
export async function setupCheck(env){if(!configured(env))throw new Error('github_setup');const value=await remote(env).check();return {...value,isolateCheck:++checks,clientGeneration:generation};}
export async function deliver(db,env,id,installation,now,options){
 if(!configured(env))return null;
 const claimed=await db.prepare("UPDATE reports SET state='in_flight',updated_at=? WHERE id=? AND installation_id=? AND state='reserved' RETURNING body")
  .bind(now,id,installation).first();
 if(!claimed)return null;
 let number;
 try{number=await remote(env,options).create(contract.parse(claimed.body));}
 catch(error){
  // Ambiguous network outcomes are never made eligible for another issue POST.
  const code=['github_setup','github_auth','github_throttled','github_validation','github_unavailable','github_response','github_network'].includes(error.code)?error.code:'delivery_failed';
  await db.prepare("UPDATE reports SET state=?,updated_at=?,failure_code=? WHERE id=? AND state='in_flight'")
   .bind(error.uncertain?'uncertain':'needs_review',now,code,id).run();
  return null;
 }
 // If this write fails, in_flight survives; a later read reconciles instead of creating again.
 await db.prepare("UPDATE reports SET state='created',issue_number=?,body=NULL,updated_at=? WHERE id=? AND state='in_flight'").bind(number,now,id).run();
 return number;
}
export async function reconcile(db,env,row,now,options){
 if(!configured(env)||!row.body||!['uncertain','in_flight'].includes(row.state)||now-(row.updated_at||row.created_at)<30)return row;
 // Claim a reconciliation attempt without ever returning the row to reserved.
 const claim=await db.prepare("UPDATE reports SET updated_at=? WHERE id=? AND state=? AND COALESCE(updated_at,created_at)<=? RETURNING body")
  .bind(now,row.id,row.state,now-30).first();
 if(!claim)return row;
 let number;
 try{number=await remote(env,options).reconcile(contract.parse(claim.body),row.created_at);}catch{return row;}
 if(number){await db.prepare("UPDATE reports SET state='created',issue_number=?,body=NULL,updated_at=? WHERE id=? AND state IN ('uncertain','in_flight')").bind(number,now,row.id).run();return {...row,state:'created',issue_number:number};}
 await db.prepare("UPDATE reports SET state='needs_review',updated_at=? WHERE id=? AND state IN ('uncertain','in_flight')").bind(now,row.id).run();
 return {...row,state:'needs_review'};
}
export async function cleanup(db,now){
 // Never discard uncertain outcome metadata or make it eligible for a new POST.
 await db.batch([
  db.prepare('DELETE FROM rate_counters WHERE bucket IN (SELECT bucket FROM rate_counters WHERE expires_at<? LIMIT 500)').bind(now),
  db.prepare("UPDATE reports SET body=NULL,state=CASE WHEN state='created' THEN state ELSE 'needs_review' END WHERE id IN (SELECT id FROM reports WHERE body IS NOT NULL AND created_at<? LIMIT 100)").bind(now-7*86400),
  db.prepare("DELETE FROM pairings WHERE id IN (SELECT id FROM pairings WHERE created_at<? AND (state='pending' OR state='revoked' OR credential_expires_at<?) AND NOT EXISTS(SELECT 1 FROM reports WHERE reports.installation_id=pairings.id) LIMIT 100)").bind(now-86400,now)
 ]);
}
