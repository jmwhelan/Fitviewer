import {test} from 'node:test';
import assert from 'node:assert/strict';
import {github,configured} from '../src/github.mjs';
import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
import {testEnv,fake,report} from './helpers.mjs';
const expected=contract.format(report),stamp=Math.floor(Date.now()/1000);
test('real RSA JWT signing, scoped token and exact canonical issue; token is cached',async()=>{
 const f=fake(),client=github(testEnv,{fetch:f.fetch});
 assert.equal(await client.create(report),37);assert.equal(await client.create(report),37);assert.equal(f.tokens,1);
 assert.equal(f.issues[0].body,expected.body);assert.equal(f.issues[0].title,expected.title);
});
test('GitHub auth, validation, throttling, 5xx and lost responses are classified without leaking errors',async()=>{
 for(const status of [401,403,422,429,500]){
  const f=fake({createStatus:status});
  await assert.rejects(github(testEnv,{fetch:f.fetch}).create(report),e=>e.uncertain===(status>=500)&&/^github_/.test(e.code)&&!e.message.includes('SECRET'));
 }
 const f=fake({lostResponse:true});await assert.rejects(github(testEnv,{fetch:f.fetch}).create(report),e=>e.uncertain&&e.code==='github_network');
 const t=fake({tokenStatus:401});await assert.rejects(github(testEnv,{fetch:t.fetch}).create(report),e=>!e.uncertain&&e.code==='github_auth');assert.equal(t.creates,0);
});
test('reconciliation requires exact body/title and configured bot; ambiguous/missing matches return null',async()=>{
 const issue={...expected,number:5,user:{id:456}};
 for(const [rows,result] of [[[issue],5],[[],null],[[issue,{...issue,number:6}],null],[[{...issue,user:{id:999}}],null],[[{...issue,body:issue.body+'extra'}],null]]){
  const f=fake({rows});assert.equal(await github(testEnv,{fetch:f.fetch}).reconcile(report,stamp),result);assert.equal(f.creates,0);
 }
});
test('missing/invalid configuration never calls GitHub; unexpected create response is uncertain',async()=>{
 assert.equal(configured({}),false);const f=fake();await assert.rejects(github({},{fetch:f.fetch}).create(report));assert.equal(f.calls.length,0);
 const bad=fake({badResponse:true});await assert.rejects(github(testEnv,{fetch:bad.fetch}).create(report),e=>e.uncertain&&e.code==='github_response');
});
