'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const app=path.resolve(process.argv[2]||'apps/fitviewer_dashcam');
const {network}=require(path.join(app,'report-network'));
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fitviewer-uplink-')),lease=path.join(directory,'uplink.json');
function lookup(transport,all){return new Promise((resolve,reject)=>transport.lookup('reports.example.workers.dev',{all:!!all},(error,address,family)=>error?reject(error):resolve({address,family})));}
async function refused(transport,code){try{await lookup(transport);assert.fail('expected refusal');}catch(error){assert.strictEqual(error.code,code);assert(!/PRIVATE/.test(error.message));}}
async function main(){
 let seen=[],cancelled=0,pending;
 const options={resolver:()=>({setServers(servers){seen.push(servers);},resolve4(host,callback){assert.strictEqual(host,'reports.example.workers.dev');process.nextTick(()=>callback(null,['203.0.113.1']));},cancel(){cancelled++;}})};
 try{
  fs.writeFileSync(lease,JSON.stringify({dns:['192.168.8.1']}));
  const first=network(lease,options);assert.deepStrictEqual(await lookup(first),{address:'203.0.113.1',family:4});first.cancel();assert.strictEqual(cancelled,1);
  fs.writeFileSync(lease,JSON.stringify({dns:['192.168.9.1']}));
  assert.deepStrictEqual(await lookup(network(lease,options),true),{address:[{address:'203.0.113.1',family:4}],family:undefined});
  assert.deepStrictEqual(seen,[['192.168.8.1'],['192.168.9.1']]);
  for(const body of ['PRIVATE',JSON.stringify({dns:[]}),JSON.stringify({dns:['PRIVATE']}),JSON.stringify({dns:Array(5).fill('1.1.1.1')}),'x'.repeat(8193)]){
   fs.writeFileSync(lease,body);await refused(network(lease,options),'EHOSTUNREACH');
  }
  fs.unlinkSync(lease);await refused(network(lease,options),'EHOSTUNREACH');
  fs.writeFileSync(path.join(directory,'other'),JSON.stringify({dns:['1.1.1.1']}));fs.symlinkSync('other',lease);await refused(network(lease,options),'EHOSTUNREACH');fs.unlinkSync(lease);
  fs.mkdirSync(lease);await refused(network(lease,options),'EHOSTUNREACH');fs.rmdirSync(lease);
  fs.writeFileSync(lease,JSON.stringify({dns:['192.168.8.1']}));
  await refused(network(lease,{resolver:()=>({setServers(){},resolve4(host,callback){const error=new Error('PRIVATE');error.code='ENOTFOUND';callback(error);}})}),'ENOTFOUND');
  let callbackCount=0;
  const waiting=network(lease,{resolver:()=>({setServers(){},resolve4(host,callback){pending=callback;},cancel(){cancelled++;}})});
  waiting.lookup('reports.example.workers.dev',{},()=>callbackCount++);
  while(!pending)await new Promise(resolve=>setImmediate(resolve));
  waiting.cancel();pending(null,['203.0.113.2']);assert.strictEqual(callbackCount,0);assert.strictEqual(cancelled,2);
  console.log('MGU app lease DNS: per-request servers, IPv4 lookup signatures, bounded/missing/malformed/symlink/directory lease refusal, sanitized errors and resolver cancellation passed on '+process.version);
 }finally{fs.readdirSync(directory).forEach(name=>fs.unlinkSync(path.join(directory,name)));fs.rmdirSync(directory);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
