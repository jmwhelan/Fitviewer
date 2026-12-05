// Narrow, owner-operated acceptance window. Absent variables mean fully disabled.
const id=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export function acceptance(env,installation){
 return env.REPORTS_ENABLED==='false'&&id(env.SETUP_REPORT_ID)&&id(env.SETUP_INSTALLATION_ID)&&env.SETUP_INSTALLATION_ID===installation&&typeof env.SETUP_PAYLOAD_SHA256==='string'&&/^[a-f0-9]{64}$/.test(env.SETUP_PAYLOAD_SHA256);
}
export function issueTemplate(report,env,contract){
 const issue=contract.format(report);
 if(report.reportId!==env.SETUP_REPORT_ID)return issue;
 return {title:'[SYNTHETIC SETUP TEST] '+issue.title,
  body:'**Synthetic integration test, authorized by the repository owner. No real vehicle error, footage or personal data. No action required.**\n\n'+issue.body};
}
