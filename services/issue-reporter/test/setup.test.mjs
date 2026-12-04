import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {verifyApp} from '../tools/configure-github.mjs';
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});const pem=privateKey.export({type:'pkcs8',format:'pem'});
function fake(options={}){const calls=[];return {calls,fetch:async(url,request)=>{calls.push({url,method:request.method});assert.equal(request.redirect,'error');let value;
 if(url.endsWith('/app'))value={id:6065879,slug:'jmwhelan-fitviewer-reports',owner:{login:'jmwhelan'},permissions:{issues:'write',metadata:'read',...(options.extraPermission?{contents:'read'}:{})},events:[]};
 else if(url.includes('/app/installations?'))value=options.missing?[]:[{id:1234,account:{login:'jmwhelan'},repository_selection:options.all?'all':'selected'}];
 else if(url.endsWith('/access_tokens')){assert.deepEqual(JSON.parse(request.body),{permissions:{metadata:'read'}});value={token:'synthetic-read-only-token'};}
 else if(url.includes('/installation/repositories?'))value={total_count:options.extraRepo?2:1,repositories:[{id:1483825863,full_name:'jmwhelan/Fitviewer'}]};
 else if(url.endsWith('/installation/token'))return new Response(null,{status:204});
 else value={id:365023255,login:'jmwhelan-fitviewer-reports[bot]',type:'Bot'};
 return new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
 }};}
test('setup verifies private App permissions and exactly one selected repo using metadata-only token',async()=>{
 const f=fake(),ids=await verifyApp('6065879',pem,{fetch:f.fetch});assert.equal(ids.GITHUB_INSTALLATION_ID,'1234');assert.equal(ids.GITHUB_BOT_ID,'365023255');assert(f.calls.some(c=>c.method==='DELETE'&&c.url.endsWith('/installation/token')));assert(!f.calls.some(c=>c.url.endsWith('/issues')));
});
test('setup refuses extra permissions, all repositories and additional selected repositories',async()=>{
 for(const option of [{extraPermission:true},{all:true},{extraRepo:true}]){const f=fake(option);await assert.rejects(verifyApp('6065879',pem,{fetch:f.fetch}));if(option.extraRepo)assert(f.calls.some(c=>c.method==='DELETE'));}
});

test('missing installation stops setup before minting any token or configuring Cloudflare',async()=>{const f=fake({missing:true});await assert.rejects(verifyApp('6065879',pem,{fetch:f.fetch}),/installation_missing/);assert(!f.calls.some(c=>c.url.endsWith('/access_tokens')));});
