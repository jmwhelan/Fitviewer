'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const contract=require('./report-contract');
const copy=value=>JSON.parse(JSON.stringify(value));
const secret=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const id=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const states=['saved','sending','not_found','reserved','in_flight','uncertain','created','needs_review','expired'];
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function store(directory,service){
    const file=path.join(directory,'fitviewer-reporting.json');
    let state={schemaVersion:1,service,enrollment:null,pairing:null,reports:[]},bad=false,chain=Promise.resolve();
    function validate(value){
        if(!value||value.schemaVersion!==1||value.service!==service||!Array.isArray(value.reports)||value.reports.length>200)throw new Error('storage_invalid');
        if(value.enrollment&&(!id(value.enrollment.id)||!secret(value.enrollment.credential)||!Number.isSafeInteger(value.enrollment.expiresAt)))throw new Error('storage_invalid');
        if(value.pairing&&(!secret(value.pairing.proof)||!secret(value.pairing.credential)||!id(value.pairing.id)||!Number.isSafeInteger(value.pairing.expiresAt)))throw new Error('storage_invalid');
        const seen=new Set(),events=new Set();let bodies=0;
        value.reports.forEach(row=>{
            if(!row||!id(row.id)||!id(row.eventId)||seen.has(row.id)||events.has(row.eventId)||!states.includes(row.state)||!Number.isSafeInteger(row.createdAt)||(row.installation!==null&&!id(row.installation))||!secret(row.sha256))throw new Error('storage_invalid');
            seen.add(row.id);events.add(row.eventId);
            if(row.json!==null){const parsed=contract.parse(row.json);contract.format(parsed);if(parsed.reportId!==row.id||parsed.event.id!==row.eventId||hash(JSON.stringify(parsed))!==row.sha256)throw new Error('storage_invalid');bodies++;}
            if(row.state==='created'&&(!Number.isSafeInteger(row.issueNumber)||row.issueNumber<1))throw new Error('storage_invalid');
        });
        if(bodies>10)throw new Error('queue_full');
        return value;
    }
    const ready=new Promise(resolve=>fs.stat(file,(error,stat)=>{
        if(error){if(error.code!=='ENOENT')bad=true;return resolve();}
        if(!stat.isFile()||stat.size>256*1024){bad=true;return resolve();}
        fs.readFile(file,'utf8',(error,body)=>{try{if(error)throw error;state=validate(JSON.parse(body));state.reports.forEach(row=>{if(row.state==='sending')row.state='uncertain';});}catch(error){bad=true;}resolve();});
    }));
    function write(next){return new Promise((resolve,reject)=>{
        const temporary=file+'.new',body=JSON.stringify(validate(next));
        if(Buffer.byteLength(body)>256*1024)return reject(new Error('queue_full'));
        fs.writeFile(temporary,body,{mode:0o600,flag:'wx'},error=>{
            if(error)return reject(new Error('storage_failed'));
            fs.rename(temporary,file,error=>{if(error){fs.unlink(temporary,()=>{});reject(new Error('storage_failed'));}else{state=next;resolve();}});
        });
    });}
    function change(fn){const task=chain.then(()=>ready).then(()=>{if(bad)throw new Error('storage_invalid');const next=copy(state);const result=fn(next);return write(next).then(()=>result);});chain=task.catch(()=>{});return task;}
    function trim(next){const cutoff=Date.now()-7*86400000;next.reports.forEach(row=>{if(row.json!==null&&row.createdAt<cutoff){row.json=null;if(row.state!=='created')row.state='expired';}});}
    return {
        ready,snapshot:()=>copy(state),failed:()=>bad,
        add(preview){return change(next=>{trim(next);const existing=next.reports.find(row=>row.eventId===preview.report.event.id);if(existing)return existing.id;
            if(next.reports.length>=200||next.reports.filter(row=>row.json!==null).length>=10)throw new Error('queue_full');
            const parsed=contract.parse(preview.json);if(JSON.stringify(parsed)!==preview.json||hash(preview.json)!==preview.sha256)throw new Error('invalid_report');
            next.reports.push({id:parsed.reportId,eventId:parsed.event.id,json:preview.json,sha256:preview.sha256,createdAt:Date.now(),state:'saved',installation:null});return parsed.reportId;});},
        update(reportId,update){return change(next=>{trim(next);const row=next.reports.find(row=>row.id===reportId);if(!row)throw new Error('not_found');
            if(!states.includes(update.state))throw new Error('invalid_state');
            if(update.installation!==undefined){if(row.installation&&row.installation!==update.installation)throw new Error('enrollment_changed');row.installation=update.installation;}
            row.state=update.state;if(update.state==='created'){row.issueNumber=update.issueNumber;row.json=null;}
        });},
        anonymous(){return ready.then(()=>{
            if(bad)throw new Error('storage_invalid');
            if(!state.enrollment&&!state.pairing&&!state.reports.some(row=>row.installation))return;
            return change(next=>{next.enrollment=null;next.pairing=null;next.reports.forEach(row=>{row.installation=null;});});
        });},
        pair(value){return change(next=>{next.pairing=value;});},
        enroll(value){return change(next=>{next.enrollment=value;next.pairing=null;});},
        expire(){return change(trim);},
        cancel(reportId){return change(next=>{const row=next.reports.find(row=>row.id===reportId);if(row){row.json=null;if(row.state!=='created')row.state='expired';}});}
    };
}
module.exports={store};
