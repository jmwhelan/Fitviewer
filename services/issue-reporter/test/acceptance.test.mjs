import {test} from 'node:test';
import assert from 'node:assert/strict';
import {acceptance,issueTemplate} from '../src/acceptance.mjs';
import {github} from '../src/github.mjs';
import {testEnv,fake,report} from './helpers.mjs';
import contract from '../../../apps/fitviewer_dashcam/report-contract.js';
const env={REPORTS_ENABLED:'false',SETUP_REPORT_ID:report.reportId,SETUP_INSTALLATION_ID:'d'.repeat(32),SETUP_PAYLOAD_SHA256:'e'.repeat(64)};
test('acceptance window requires all exact IDs and disabled general submissions',()=>{
 assert(acceptance(env,env.SETUP_INSTALLATION_ID));
 for(const value of [{},{...env,REPORTS_ENABLED:'true'},{...env,SETUP_REPORT_ID:'bad'},{...env,SETUP_PAYLOAD_SHA256:'bad'}])assert(!acceptance(value,env.SETUP_INSTALLATION_ID));
 assert(!acceptance(env,'f'.repeat(32)));
});
test('only the exact synthetic report gets a fixed explicit test title/body',()=>{
 assert.deepEqual(issueTemplate(report,{},contract),contract.format(report));
 const issue=issueTemplate(report,env,contract);assert(issue.title.startsWith('[SYNTHETIC SETUP TEST]'));assert(issue.body.startsWith('**Synthetic integration test'));assert(issue.body.includes(contract.format(report).body));
});
test('read-only GitHub check exercises cold signing then warm token without creating issues',async()=>{
 const f=fake(),client=github(testEnv,{fetch:f.fetch});
 assert.equal((await client.check()).tokenCache,'cold');assert.equal((await client.check()).tokenCache,'warm');assert.equal(f.tokens,1);assert.equal(f.creates,0);
});
