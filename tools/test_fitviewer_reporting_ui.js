'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),EventEmitter=require('events'),crypto=require('crypto');
const appDir=path.resolve(process.argv[2]||'apps/fitviewer_dashcam');
const {diagnostics,startLogSettings}=require(path.join(appDir,'diagnostics'));
const {capture}=require(path.join(appDir,'error-report'));
const {store}=require(path.join(appDir,'report-store'));
const {startReporting}=require(path.join(appDir,'reporting-screen'));
const service='https://reports.fitviewer-test.workers.dev';
function uiMock(){
 const app=new EventEmitter(),buttons={},labels={},enabled={},shown=[],focus=[],top=[];let screen='LOG_VIEWER';
 const ui={onClick:(id,fn)=>{buttons[id]=fn;},text:(id,value)=>{labels[id]=value;},enabled:(id,value)=>{enabled[id]=value;},visible(){},
 isVisible:name=>name===screen,hasFocus:name=>name===screen,topScreen:()=>screen,onVisible:fn=>shown.push(fn),onFocus:fn=>focus.push(fn),onTop:fn=>top.push(fn),
 open:name=>{const old=screen;screen=name;shown.forEach(fn=>fn(old,false));shown.forEach(fn=>fn(name,true));focus.forEach(fn=>fn(name));top.forEach(fn=>fn(name));}};
 return {app,ui,buttons,labels,enabled,screen:()=>screen};
}
function cleanup(dir){fs.readdirSync(dir).forEach(name=>fs.unlinkSync(path.join(dir,name)));fs.rmdirSync(dir);}
async function rejects(task,code){try{await task;assert.fail('expected rejection');}catch(error){assert.strictEqual(error.message,code);}}
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fitviewer-report-ui-'));
 const log=diagnostics(dir,'0.4.11');await log.ready;
 try{
  log.record('media_failed',{mode:'live'});const event=log.events()[0],preview=await capture(log,event.id,'unknown');
  let data=store(dir,service);await data.ready;
  const saved=await data.add(preview);assert.strictEqual(saved,preview.report.reportId);assert.strictEqual((fs.statSync(path.join(dir,'fitviewer-reporting.json')).mode&0o777),0o600);
  assert.strictEqual(await data.add(await capture(log,event.id,'unknown')),saved,'same event never gets a second report');
  const account={id:'a'.repeat(32),credential:'b'.repeat(64),expiresAt:Math.floor(Date.now()/1000)+3600};await data.enroll(account);
  await data.update(saved,{state:'sending',installation:account.id});data=store(dir,service);await data.ready;assert.strictEqual(data.snapshot().reports[0].state,'uncertain');
  await data.update(saved,{state:'created',issueNumber:19});assert.strictEqual(data.snapshot().reports[0].json,null);
  for(let i=0;i<10;i++){log.record('helper_error');await data.add(await capture(log,log.events().slice(-1)[0].id,'unknown'));}
  log.record('decoder_failed');await rejects(data.add(await capture(log,log.events().slice(-1)[0].id,'unknown')),'queue_full');
  const rows=data.snapshot().reports;assert.strictEqual(rows.filter(r=>r.json!==null).length,10);
  await data.cancel(rows[1].id);assert.strictEqual(data.snapshot().reports[1].json,null);assert.strictEqual(data.snapshot().reports[1].state,'expired');
  const mismatch=store(dir,'https://other.workers.dev');await mismatch.ready;assert(mismatch.failed());await rejects(mismatch.add(preview),'storage_invalid');
  const written=JSON.parse(fs.readFileSync(path.join(dir,'fitviewer-reporting.json'),'utf8'));written.reports[2].createdAt=Date.now()-8*86400000;fs.writeFileSync(path.join(dir,'fitviewer-reporting.json'),JSON.stringify(written));
  data=store(dir,service);await data.ready;await data.expire();assert.strictEqual(data.snapshot().reports[2].state,'expired');assert.strictEqual(data.snapshot().reports[2].json,null);
  // New isolated store for actual UI flow; previous tests retain tombstones intentionally.
  fs.unlinkSync(path.join(dir,'fitviewer-reporting.json'));data=store(dir,service);await data.ready;await data.enroll(account);
  const mock=uiMock();let sends=0,checks=0,mode='success',cancelled=0,rejectSend;
  const transport={send(json,credential){sends++;assert.strictEqual(credential,account.credential);const value=JSON.parse(json);assert(!/SECRET|PRIVATE/.test(json));
    if(mode==='pending')return {result:new Promise((resolve,reject)=>{rejectSend=reject;}),cancel(){cancelled++;const error=new Error('cancelled');error.code='cancelled';rejectSend(error);}};
    return {result:Promise.resolve({schemaVersion:1,reportId:value.reportId,state:'created',issueNumber:25}),cancel(){}};},
   status(id){checks++;return {result:Promise.resolve({schemaVersion:1,reportId:id,state:'created',issueNumber:25}),cancel(){}};}};
  const ctx={app:mock.app,ui:mock.ui,spec:{version:'0.4.11',config:{reportingEndpoint:service}},dataDir:dir};
  const reporting=startReporting(ctx,log,{store:data,client:transport});startLogSettings(ctx,log,undefined,reporting);
  mock.buttons.OPEN_LOGS();mock.buttons.LOG_VIEW();await mock.buttons.LOG_ROW_0();assert.strictEqual(mock.screen(),'REPORT_PREVIEW');assert.strictEqual(sends,0);
  assert.strictEqual(mock.enabled.REPORT_SEND,false);await mock.buttons.REPORT_SEND();assert.strictEqual(sends,0);
  const initialBody=data.snapshot().reports.length;assert.strictEqual(initialBody,0);
  for(let i=0;i<100&&mock.enabled.REPORT_NEXT;i++)await mock.buttons.REPORT_NEXT();assert(mock.enabled.REPORT_SEND);
  await Promise.all([mock.buttons.REPORT_SEND(),mock.buttons.REPORT_SEND()]);assert.strictEqual(sends,1);assert.strictEqual(mock.screen(),'REPORT_DETAIL');assert(mock.labels.REPORT_DETAIL_STATUS.includes('#25'));
  mock.ui.open('LOG_VIEWER');await mock.buttons.LOG_ROW_0();assert.strictEqual(mock.screen(),'REPORT_DETAIL');assert(mock.labels.REPORT_DETAIL_STATUS.includes('#25'));assert.strictEqual(sends,1);
  // Informational rows never become report actions, even through direct callback invocation.
  log.record('playback_stopped');mock.ui.open('LOG_VIEWER');mock.buttons.LOG_FILTER();assert.strictEqual(mock.enabled.LOG_ROW_0,false);await mock.buttons.LOG_ROW_0();assert.strictEqual(mock.screen(),'LOG_VIEWER');
  log.record('renderer_lost');await mock.buttons.LOG_ROW_0();for(let i=0;i<100&&mock.enabled.REPORT_NEXT;i++)await mock.buttons.REPORT_NEXT();
  mode='pending';const sending=mock.buttons.REPORT_SEND();
  while(!rejectSend)await new Promise(resolve=>setImmediate(resolve));
  mock.app.emit('changeVisibility',{visible:false});await sending;assert(cancelled>=1);assert.strictEqual(data.snapshot().reports.slice(-1)[0].state,'uncertain');assert.strictEqual(sends,2);
  mock.app.emit('changeVisibility',{visible:true});mock.ui.open('REPORT_SETTINGS');await mock.buttons.REPORT_PENDING_OPEN();await mock.buttons.REPORT_PENDING_0();assert.strictEqual(mock.enabled.REPORT_RETRY,false);await mock.buttons.REPORT_RETRY();assert.strictEqual(sends,2);
  await mock.buttons.REPORT_CHECK();assert.strictEqual(checks,1);assert.strictEqual(data.snapshot().reports.slice(-1)[0].state,'created');
  // Hiding and returning during capture must not open a delayed preview.
  mock.ui.open('LOG_VIEWER');log.record('decoder_failed');const preparing=reporting.select(log.events().slice(-1)[0]);
  mock.app.emit('changeVisibility',{visible:false});mock.app.emit('changeVisibility',{visible:true});await preparing;assert.strictEqual(mock.screen(),'LOG_VIEWER');
  // A stale temporary file fails closed before any further report can be sent.
  fs.writeFileSync(path.join(dir,'fitviewer-reporting.json.new'),'interrupted write');
  const held=data.snapshot().enrollment;await rejects(data.enroll(null),'storage_failed');assert.deepStrictEqual(data.snapshot().enrollment,held);fs.unlinkSync(path.join(dir,'fitviewer-reporting.json.new'));
  // Enrollment is explicit, shows only a fingerprint and stores the device-generated credential privately.
  let pairingSecrets;
  transport.begin=(proof,credential)=>{assert(/^[a-f0-9]{64}$/.test(proof));assert.notStrictEqual(proof,credential);pairingSecrets={proof,credential};return {result:Promise.resolve({schemaVersion:1,pairingId:'c'.repeat(32),expiresAt:Math.floor(Date.now()/1000)+600}),cancel(){}};};
  transport.pairing=(id,proof)=>{assert.strictEqual(id,'c'.repeat(32));assert.strictEqual(proof,pairingSecrets.proof);return {result:Promise.resolve({schemaVersion:1,state:'approved',credentialExpiresAt:Math.floor(Date.now()/1000)+3600}),cancel(){}};};
  mock.ui.open('REPORT_SETTINGS');await mock.buttons.REPORT_ENROLL();assert(mock.labels.REPORT_FINGERPRINT.includes('c'.repeat(32)));assert(!JSON.stringify(mock.labels).includes(pairingSecrets.credential));
  await mock.buttons.REPORT_PAIR_CHECK();assert.strictEqual(data.snapshot().enrollment.credential,pairingSecrets.credential);assert.strictEqual(data.snapshot().pairing,null);
  await mock.buttons.REPORT_FORGET();assert.strictEqual(data.snapshot().enrollment,null);assert(mock.labels.REPORT_CONFIG_STATUS.includes('revoke'));
  // Enrollment failure displays a fixed actionable reason and survives sanitized export.
  for(const entry of [['network','connect'],['timeout','timed out'],['invalid_response','unexpected'],['unavailable','HTTP 503']]){
   transport.begin=()=>{const error=new Error(entry[0]);error.code=entry[0];if(entry[0]==='unavailable')error.httpStatus=503;return {result:Promise.reject(error),cancel(){}};};
   await mock.buttons.REPORT_ENROLL();assert(mock.labels.REPORT_CONFIG_STATUS.includes(entry[1]));
   const last=log.events().slice(-1)[0];assert.strictEqual(last.code,'settings_error');assert.strictEqual(last.operation,'pair');
   assert(!JSON.stringify(last).includes(pairingSecrets.credential));
  }
  transport.begin=()=>{const error=new Error('network');error.code='network';error.networkCode='ENOTFOUND';return {result:Promise.reject(error),cancel(){}};};
  await mock.buttons.REPORT_ENROLL();assert(mock.labels.REPORT_CONFIG_STATUS.includes('DNS lookup'));
  // No automatic upload from reopening, log arrival, or restart.
  const before=sends;log.record('helper_error');await data.ready;mock.ui.open('REPORT_SETTINGS');assert.strictEqual(sends,before);mock.app.emit('shutdown');await mock.buttons.REPORT_ENROLL();assert.strictEqual(sends,before);
  await log.flush();
  fs.writeFileSync(path.join(dir,'fitviewer-reporting.json'),'corrupt');const broken=store(dir,service);await broken.ready;assert(broken.failed());await rejects(broken.enroll(account),'storage_invalid');
  console.log('Private report queue, stable retries, quotas/expiry, public preview consent, row selection and visibility cancellation passed on '+process.version);
 }finally{await log.flush();cleanup(dir);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
