"use strict";
const assert=require('assert'),path=require('path'),EventEmitter=require('events');
const source=path.resolve(process.argv[2]||'apps/fitviewer_dashcam');
const {startWifiStatus,networkName}=require(path.join(source,'wifi-status'));
const flush=()=>new Promise(setImmediate);
async function main(){
 const app=new EventEmitter(), listeners={visible:[],focus:[],top:[]}, labels=[],requests=[];
 let top='MAIN',now=10000,cancelled=0;const originalNow=Date.now;Date.now=()=>now;
 const ui={isVisible:name=>name===top,hasFocus:name=>name===top,topScreen:()=>top,
  onVisible:fn=>listeners.visible.push(fn),onFocus:fn=>listeners.focus.push(fn),onTop:fn=>listeners.top.push(fn)};
 const send=message=>{assert.deepStrictEqual(message,{op:'status'});let resolve,reject;const task={message,result:new Promise((ok,no)=>{resolve=ok;reject=no;}),cancel(){cancelled++;}};task.resolve=resolve;task.reject=reject;requests.push(task);return task;};
 try{
  const monitor=startWifiStatus({app,ui},value=>labels.push(value),send);
  assert.strictEqual(requests.length,1);monitor.poll();assert.strictEqual(requests.length,1);
  requests[0].resolve({code:'ok',current:'FITCAMX-camera'});await flush();assert.strictEqual(labels.slice(-1)[0],'FITCAMX-camera');
  monitor.poll();assert.strictEqual(requests.length,1,'poll interval is bounded');
  now+=5001;monitor.poll();requests[1].resolve({code:'ok',current:'Home Wi-Fi'});await flush();assert.strictEqual(labels.slice(-1)[0],'Home Wi-Fi');
  now+=5001;monitor.poll();app.emit('changeVisibility',{visible:false});assert.strictEqual(cancelled,1);
  requests[2].resolve({code:'ok',current:'STALE-NETWORK'});await flush();assert(!labels.includes('STALE-NETWORK'));
  now+=5001;monitor.poll();assert.strictEqual(requests.length,3,'hidden application never polls');
  app.emit('changeVisibility',{visible:true});assert.strictEqual(requests.length,4);
  requests[3].resolve({code:'ok',current:null,joining:'Target'});await flush();assert.strictEqual(labels.slice(-1)[0],'Connecting…');
  for(const [reply,label] of [[{code:'ok',current:null},'Not connected'],[{code:'unavailable'},'Unavailable'],[{code:'ok',current:'bad\nname'},'Unavailable'],[{code:'ok',current:'x'.repeat(33)},'Unavailable'],[{code:'ok'},'Unavailable']]){
   now+=5001;monitor.poll();requests.slice(-1)[0].resolve(reply);await flush();assert.strictEqual(labels.slice(-1)[0],label);
  }
  now+=5001;monitor.poll();requests.slice(-1)[0].reject(new Error('private transport error'));await flush();assert.strictEqual(labels.slice(-1)[0],'Unavailable');
  top='LOGS';listeners.top.forEach(fn=>fn(top));now+=5001;monitor.poll();const held=requests.length;
  assert.strictEqual(labels.slice(-1)[0],'Checking…');
  top='MAIN';listeners.top.forEach(fn=>fn(top));assert.strictEqual(requests.length,held+1);
  app.emit('shutdown');const last=requests.slice(-1)[0];last.resolve({code:'ok',current:'AFTER-SHUTDOWN'});await flush();now+=5001;monitor.poll();assert(!labels.includes('AFTER-SHUTDOWN'));assert.strictEqual(requests.length,held+1);
  const name='FITCAMX-0123456789-ABCDEFGHIJKLM';assert.strictEqual(Buffer.byteLength(name),32);assert.strictEqual(networkName(name),name);
  assert.strictEqual(networkName('café'), 'café');assert.strictEqual(networkName('bad\u202ename'),null);
  assert.strictEqual(networkName('💡'.repeat(9)),null);
  assert(requests.every(r=>Object.keys(r.message).join(',')==='op'));
  console.log('Read-only menu Wi-Fi: connected/change/disconnected/unavailable, bounds, visibility, stale results, shutdown and five-second polling passed on '+process.version);
 }finally{app.emit('shutdown');Date.now=originalNow;}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
