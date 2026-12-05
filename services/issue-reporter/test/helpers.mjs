import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
export const testEnv={GITHUB_APP_ID:'123',GITHUB_INSTALLATION_ID:'234',GITHUB_REPOSITORY_ID:'345',GITHUB_BOT_ID:'456',GITHUB_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})};
export const report=JSON.parse(readFileSync(new URL('../../../docs/reporting/fixtures/report-v1.json',import.meta.url)));
const expected=contract.format(report),stamp=Math.floor(Date.now()/1000);
const response=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
export function fake(options={}) {
 const calls=[]; const state={creates:0,tokens:0,issues:[],calls};
 state.fetch=async(url,request)=>{
  calls.push({url,method:request.method});
  assert(url.startsWith('https://api.github.com/'));assert.equal(request.redirect,'manual');assert.equal(request.headers['X-GitHub-Api-Version'],'2026-03-10');
  if(url.endsWith('/access_tokens')){
   state.tokens++;
   const jwt=request.headers.Authorization.slice(7),[head,payload,signature]=jwt.split('.');
   assert(verify('RSA-SHA256',Buffer.from(head+'.'+payload),publicKey,Buffer.from(signature,'base64url')));
   const value=JSON.parse(Buffer.from(payload,'base64url'));assert.equal(value.iss,'123');assert(value.exp-value.iat<=600);
   assert.deepEqual(JSON.parse(request.body),{repository_ids:[345],permissions:{issues:'write'}});
   if(options.tokenStatus)return response({},options.tokenStatus);
   return response({token:'synthetic-installation-token',expires_at:new Date((stamp+3600)*1000).toISOString(),permissions:{issues:'write'}});
  }
  if(url==='https://api.github.com/repos/jmwhelan/Fitviewer'&&request.method==='GET')return response({id:345,full_name:'jmwhelan/Fitviewer'});
  if(request.method==='POST'){
   assert.equal(url,'https://api.github.com/repos/jmwhelan/Fitviewer/issues');state.creates++;
   if(options.createStatus)return response({},options.createStatus);
   const body=JSON.parse(request.body),issue={...body,number:37,user:{id:456},html_url:'https://github.com/jmwhelan/Fitviewer/issues/37'};
   state.issues.push(issue);
   if(options.lostResponse)throw new Error('simulated lost response containing SECRET');
   if(options.badResponse)return response({...issue,html_url:'https://evil.test/37'});
   return response(issue,201);
  }
  return response(options.rows||state.issues);
 };
 return state;
}
