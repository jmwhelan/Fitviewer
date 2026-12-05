// GitHub App credentials live only in Worker secrets. No arbitrary destinations.
import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
import {issueTemplate} from './acceptance.mjs';
const ROOT='https://api.github.com', REPO='/repos/'+contract.REPOSITORY;
const enc=new TextEncoder();
export class GitHubFailure extends Error {
 constructor(code,uncertain=false){super(code);this.code=code;this.uncertain=uncertain;}
}
const failure=(code,uncertain)=>{throw new GitHubFailure(code,uncertain);};
const numeric=value=>typeof value==='string'&&/^[1-9][0-9]{0,14}$/.test(value)&&Number.isSafeInteger(Number(value));
function base64(bytes){let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
export function configured(env){return ['GITHUB_APP_ID','GITHUB_INSTALLATION_ID','GITHUB_REPOSITORY_ID','GITHUB_BOT_ID'].every(k=>numeric(env[k]))&&typeof env.GITHUB_PRIVATE_KEY==='string'&&env.GITHUB_PRIVATE_KEY.startsWith('-----BEGIN PRIVATE KEY-----');}
export function github(env,options={}) {
 const fetcher=options.fetch||fetch, now=options.now||(()=>Math.floor(Date.now()/1000));
 let cached, signing;
 async function api(path,token,method='GET',body,mayCreate=false) {
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8000);
  let response, reader;
  try {
   response=await fetcher(ROOT+path,{method,redirect:'manual',signal:ctrl.signal,headers:{'Accept':'application/vnd.github+json','Authorization':'Bearer '+token,
    'X-GitHub-Api-Version':'2026-03-10','User-Agent':'FitViewer-Issue-Reporter',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   if(!response.ok) failure(response.status===429||response.status===403?'github_throttled':response.status===401?'github_auth':response.status===422?'github_validation':'github_unavailable',mayCreate&&response.status>=500);
   if(!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||'')) failure('github_response',mayCreate);
   reader=response.body.getReader();let size=0;const chunks=[];
   while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>256*1024)failure('github_response',mayCreate);chunks.push(part.value);}
   const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
   try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{failure('github_response',mayCreate);}
  }catch(error){if(error instanceof GitHubFailure)throw error;failure('github_network',mayCreate);}
  finally{clearTimeout(timer);if(reader)reader.cancel().catch(()=>{});else if(response&&response.body)response.body.cancel().catch(()=>{});}
 }
 async function token(){
  if(!configured(env))failure('github_setup');
  if(cached&&cached.expires>now()+60)return cached.token;
  if(!signing){
   signing=(async()=>{
    const pem=env.GITHUB_PRIVATE_KEY.replace('-----BEGIN PRIVATE KEY-----','').replace('-----END PRIVATE KEY-----','').replace(/\s/g,'');
    let key;try{key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);}catch{failure('github_setup');}
    const head=base64(enc.encode(JSON.stringify({alg:'RS256',typ:'JWT'}))), payload=base64(enc.encode(JSON.stringify({iat:now()-60,exp:now()+540,iss:env.GITHUB_APP_ID})));
    const input=head+'.'+payload;
    const jwt=input+'.'+base64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(input))));
    const value=await api('/app/installations/'+env.GITHUB_INSTALLATION_ID+'/access_tokens',jwt,'POST',{repository_ids:[Number(env.GITHUB_REPOSITORY_ID)],permissions:{issues:'write'}});
    const expires=Math.floor(Date.parse(value.expires_at)/1000);
    if(typeof value.token!=='string'||value.token.length<10||value.token.length>8192||!Number.isFinite(expires)||expires<=now()+60||expires>now()+7200||!value.permissions||value.permissions.issues!=='write')failure('github_response');
    cached={token:value.token,expires};return value.token;
   })().finally(()=>{signing=null;});
  }
  return signing;
 }
 return {
  async check(){
   const cache=cached&&cached.expires>now()+60?'warm':'cold';
   const repo=await api(REPO,await token());
   if(repo.id!==Number(env.GITHUB_REPOSITORY_ID)||repo.full_name!==contract.REPOSITORY)failure('github_response');
   return {schemaVersion:1,githubReady:true,tokenCache:cache};
  },
  async create(report){
   const issue=issueTemplate(report,env,contract), value=await api(REPO+'/issues',await token(),'POST',issue,true);
   if(!Number.isSafeInteger(value.number)||value.number<1||value.html_url!=='https://github.com/'+contract.REPOSITORY+'/issues/'+value.number||!value.user||value.user.id!==Number(env.GITHUB_BOT_ID)||value.body!==issue.body)failure('github_response',true);
   return value.number;
  },
  async reconcile(report,createdAt){
   const expected=issueTemplate(report,env,contract),matches=[];
   const auth=await token();
   const since=encodeURIComponent(new Date((createdAt-60)*1000).toISOString());
   for(let page=1;page<=2;page++){
    const rows=await api(REPO+'/issues?state=all&sort=created&direction=desc&per_page=100&since='+since+'&page='+page,auth);
    if(!Array.isArray(rows)||rows.length>100)failure('github_response');
    for(const row of rows){if(!row.pull_request&&row.user&&row.user.id===Number(env.GITHUB_BOT_ID)&&row.body===expected.body&&row.title===expected.title&&Number.isSafeInteger(row.number)&&row.number>0)matches.push(row.number);}
    if(rows.length<100)break;
   }
   return matches.length===1?matches[0]:null;
  }
 };
}
