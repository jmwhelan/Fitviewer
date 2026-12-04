// Cloudflare-authenticated operator only. Never receives a device credential or proof.
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
const [action,id,target]=process.argv.slice(2);
if(!['approve','revoke'].includes(action)||! /^[a-f0-9]{32}$/.test(id||'')||!['--local','--remote'].includes(target)) {
    console.error('Usage: node tools/operator.mjs approve|revoke FULL_PAIRING_ID --local|--remote'); process.exit(1);
}
const input=createInterface({input:process.stdin,output:process.stdout});
const confirmed=await input.question('Compare the full fingerprint on the device. Type it again to '+action+': ');
input.close();
if(confirmed!==id) { console.error('Fingerprint did not match; no changes made.'); process.exit(1); }
const now=Math.floor(Date.now()/1000);
const sql=action==='approve'
 ? `UPDATE pairings SET state='approved',approved_at=${now},credential_expires_at=${now+30*86400} WHERE id='${id}' AND state='pending' AND expires_at>${now} RETURNING id,state,credential_expires_at;`
 : `UPDATE pairings SET state='revoked' WHERE id='${id}' RETURNING id,state;`;
const result=spawnSync(process.execPath,[fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url)),
 'd1','execute','DB',target,'--config',fileURLToPath(new URL('../wrangler.toml',import.meta.url)),'--command',sql],{stdio:'inherit'});
process.exit(result.status===null?1:result.status);
