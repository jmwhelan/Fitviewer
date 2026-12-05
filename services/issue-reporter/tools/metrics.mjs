// Host-only stream filter. Raw tail events never reach stdout or files.
import {spawn} from 'node:child_process';
import {appendFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
export function metric(event){
 const number=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
 let path;try{const raw=new URL(event.event.request.url).pathname;path=['/v1/pairings','/v1/pairings/status','/v1/reports','/v1/setup/check'].includes(raw)?raw:/^\/v1\/reports\/(?:[a-f0-9]{32}|REDACTED)$/.test(raw)?'/v1/reports/:id':'other';}catch{path='scheduled';}
 return {at:number(event.eventTimestamp),cpuMs:number(event.cpuTime),wallMs:number(event.wallTime),outcome:['ok','exception','exceededCpu','exceededMemory','canceled','unknown'].includes(event.outcome)?event.outcome:'other',path,status:number(event.event&&event.event.response&&event.event.response.status)};
}
export function parser(emit){let text='',depth=0,string=false,escape=false;
 return chunk=>{for(const c of chunk){
  if(!depth){if(c!=='{')continue;text='{';depth=1;continue;}
  text+=c;if(text.length>1024*1024){text='';depth=0;string=false;escape=false;continue;}
  if(string){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')string=false;}
  else if(c==='"')string=true;else if(c==='{')depth++;else if(c==='}')depth--;
  if(!depth){try{const value=JSON.parse(text);if(value&&typeof value==='object'&&('outcome'in value))emit(metric(value));}catch{}text='';}
 }};
}
function main(){const output=process.argv[2];if(!output)throw new Error('metrics_output_required');mkdirSync(dirname(output),{recursive:true});
 const child=spawn(process.execPath,[fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url)),'tail','--config',fileURLToPath(new URL('../wrangler.toml',import.meta.url)),'--format','json'],{stdio:['ignore','pipe','pipe']});
 child.stdout.setEncoding('utf8');child.stdout.on('data',parser(value=>{const line=JSON.stringify(value);appendFileSync(output,line+'\n',{mode:0o600});console.log(line);}));
 child.stderr.on('data',()=>{}); // No raw diagnostics or request metadata forwarded.
 process.on('SIGINT',()=>child.kill('SIGINT'));process.on('SIGTERM',()=>child.kill('SIGTERM'));
 child.on('exit',code=>{if(code&&code!==130){console.error(JSON.stringify({type:'tail_exit',code}));process.exitCode=1;}});
 console.log(JSON.stringify({type:'tail_starting'}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
