// Host-only operator utility. Never prints keys, JWTs or installation tokens.
import {readFileSync,writeFileSync,statSync,realpathSync,chmodSync} from 'node:fs';
import {createPrivateKey,sign} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
const REPOSITORY='jmwhelan/Fitviewer',REPOSITORY_ID=1483825863,SLUG='jmwhelan-fitviewer-reports';
const validId=value=>typeof value==='string'&&/^[1-9][0-9]{0,14}$/.test(value)&&Number.isSafeInteger(Number(value));
function fail(code){throw new Error(code);}
export async function verifyApp(appId,pem,options={}){
 if(!validId(appId))fail('invalid_app_id');
 const key=createPrivateKey(pem);
 if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048)fail('invalid_key');
 const now=Math.floor(Date.now()/1000),encoded=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const input=encoded({alg:'RS256',typ:'JWT'})+'.'+encoded({iat:now-60,exp:now+540,iss:appId});
 const jwt=input+'.'+sign('RSA-SHA256',Buffer.from(input),key).toString('base64url');
 const fetcher=options.fetch||fetch;
 async function api(path,token=jwt,method='GET',body){
  const response=await fetcher('https://api.github.com'+path,{method,redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'FitViewer-Setup',...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)fail('github_setup_request_failed');
  if(response.status===204)return null;
  const reader=response.body.getReader();let size=0;const chunks=[];
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>256*1024)fail('github_setup_response');chunks.push(part.value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  finally{await reader.cancel().catch(()=>{});}
 }
 const app=await api('/app');
 if(String(app.id)!==appId||app.slug!==SLUG||!app.owner||app.owner.login!=='jmwhelan'||!app.permissions||app.permissions.issues!=='write'||app.permissions.metadata!=='read'||Object.keys(app.permissions).some(k=>!['issues','metadata'].includes(k))||(app.events||[]).length)fail('app_permissions_mismatch');
 const installs=await api('/app/installations?per_page=100');
 if(Array.isArray(installs)&&installs.length===0)fail('installation_missing');
 if(!Array.isArray(installs)||installs.length!==1)fail('installation_scope_mismatch');
 const installation=installs[0];
 if(!installation.account||installation.account.login!=='jmwhelan'||installation.repository_selection!=='selected'||installation.suspended_at||!validId(String(installation.id)))fail('installation_scope_mismatch');
 const token=await api('/app/installations/'+installation.id+'/access_tokens',jwt,'POST',{permissions:{metadata:'read'}});
 if(typeof token.token!=='string'||token.token.length>8192)fail('github_setup_response');
 try{
  const repos=await api('/installation/repositories?per_page=2',token.token);
  if(repos.total_count!==1||!Array.isArray(repos.repositories)||repos.repositories.length!==1||repos.repositories[0].id!==REPOSITORY_ID||repos.repositories[0].full_name!==REPOSITORY)fail('installation_scope_mismatch');
 }finally{await api('/installation/token',token.token,'DELETE');}
 const bot=await api('/users/'+encodeURIComponent(SLUG+'[bot]'),null);
 if(bot.login!==SLUG+'[bot]'||bot.type!=='Bot'||!validId(String(bot.id)))fail('bot_mismatch');
 return {GITHUB_APP_ID:appId,GITHUB_INSTALLATION_ID:String(installation.id),GITHUB_REPOSITORY_ID:String(REPOSITORY_ID),GITHUB_BOT_ID:String(bot.id)};
}
async function main(){
 const [appId,filename,mode]=process.argv.slice(2);
 if(!['--check','--apply'].includes(mode))fail('usage_app_id_pem_path_check_or_apply');
 const config=fileURLToPath(new URL('../wrangler.toml',import.meta.url)),repo=fileURLToPath(new URL('../../../',import.meta.url));
 const actual=realpathSync(filename);if(actual.startsWith(repo)||!statSync(actual).isFile()||statSync(actual).size>32768)fail('key_must_be_private_file_outside_repo');
 chmodSync(actual,0o600);const key=createPrivateKey(readFileSync(actual));
 const pem=key.export({type:'pkcs8',format:'pem'});
 const identifiers=await verifyApp(appId,pem);
 console.log(JSON.stringify({verified:true,repository:REPOSITORY,permissions:['issues:write','metadata:read'],...identifiers}));
 if(mode==='--check')return;
 let configuration=readFileSync(config,'utf8');if(!/^REPORTS_ENABLED = "false"$/m.test(configuration))fail('disable_submissions_first');
 for(const [name,value]of Object.entries(identifiers)){
  const expression=new RegExp('^'+name+' = "[^"]*"$','m');
  if(expression.test(configuration))configuration=configuration.replace(expression,name+' = "'+value+'"');
  else configuration=configuration.replace('[vars]','[vars]\n'+name+' = "'+value+'"');
 }
 writeFileSync(config,configuration);
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url)),'secret','put','GITHUB_PRIVATE_KEY','--config',config],{input:pem,encoding:'utf8',timeout:60000,maxBuffer:128*1024});
 if(result.status!==0)fail('cloudflare_secret_failed');
 console.log(JSON.stringify({cloudflarePrivateKeyConfigured:true,submissionsEnabled:false}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{const allowed=['invalid_app_id','invalid_key','app_permissions_mismatch','installation_missing','installation_scope_mismatch','github_setup_request_failed','github_setup_response','bot_mismatch','disable_submissions_first','cloudflare_secret_failed','key_must_be_private_file_outside_repo','usage_app_id_pem_path_check_or_apply'];console.error(JSON.stringify({ok:false,code:allowed.includes(error.message)?error.message:'github_configuration_failed'}));process.exitCode=1;});
