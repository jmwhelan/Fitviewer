'use strict';
const crypto=require('crypto'),path=require('path');
const {network}=require('./report-network');
const {watchScreen}=require('./screen-visibility');
const {capture}=require('./error-report');
const {store}=require('./report-store');
const {client,endpoint}=require('./report-client');
const SCREENS=['LOG_VIEWER','REPORT_PREVIEW','REPORT_SETTINGS','REPORT_PENDING','REPORT_DETAIL'];
const messages={saved:'Saved for manual sending.',sending:'Sending; outcome may be uncertain.',not_found:'Not received. You can send this same approved report.',reserved:'Reserved; use Retry approved report.',in_flight:'Pending confirmation. Check status later.',uncertain:'Outcome uncertain. Check status; do not create another report.',created:'Issue created.',needs_review:'Needs owner review. No automatic retry.',expired:'Local payload removed. This cannot remove a public issue.'};
function startReporting(ctx,log,options={}){
    let service='',transport=null;
    try{service=endpoint((ctx.spec.config||{}).reportingEndpoint);transport=options.client||client(service,{network:()=>network(path.join(ctx.dataDir,'uplink.json'))});}catch(error){}
    const data=options.store||store(ctx.dataDir,service);
    let closed=false,working=false,request=null,requestScreen=null,selected=null,preview=null,page=0,seenLast=false,listPage=0,listRows=[],lastPoll=0,visibilityEpoch=0,activeScreen=null;
    const guards={};
    const text=(id,value)=>ctx.ui.text(id,value,0,'Text',{literal:true});
    const visible=screen=>!closed&&guards[screen]&&guards[screen]();
    function note(id,error){
        const code=error&&(error.code||error.message);
        const known={enrollment_required:'Reporting enrollment is required or has expired.',queue_full:'Report storage is full.',storage_invalid:'Reporting storage needs owner attention.',storage_failed:'Report could not be saved. Nothing new will be sent.',enrollment_changed:'This report belongs to a different enrollment.',rate_limited:'Service limit reached. Wait before trying again.',report_conflict:'Report conflict; owner review required.',cancelled:'Request cancelled. A sent report may still exist.',tls_failed:'Secure connection could not be verified. Check the head unit date/time and certificate trust.',reporting_not_configured:'Reporting service setup is pending.',
            network:'Fit Viewer could not connect to reporting. Check internet access from the app.',
            timeout:'Reporting request timed out. Check internet access and try again.',
            invalid_response:'The reporting service returned an unexpected response.',
            redirect_refused:'Reporting connection was redirected and refused.',
            invalid_report:'The reporting service rejected the request.',
            not_found:'The reporting request was not found.',
            unavailable:'The reporting service is unavailable. Try again later.'};
        let message=known[code]||'Reporting failed. Saved reports remain available for a manual status check.';
        if(code==='network'&&error&&error.networkCode==='EHOSTUNREACH')message='Internet uplink unavailable to Fit Viewer. Check the MGU Store internet connection.';
        if(code==='network'&&error&&['ENOTFOUND','EAI_AGAIN'].includes(error.networkCode))message='Reporting DNS lookup failed. Check internet access and DNS from the app.';
        if(error&&Number.isInteger(error.httpStatus)&&error.httpStatus>=100&&error.httpStatus<=599)message+=' HTTP '+error.httpStatus+'.';
        text(id,message);
        // Existing schema only: fixed classification, status and allowed errno.
        // Never log exception text, pairing IDs, proofs, credentials or payloads.
        if(id==='REPORT_CONFIG_STATUS'&&code!=='cancelled')log.record('settings_error',{
            operation:'pair',errorCode:({network:'network',timeout:'timeout',tls_failed:'http',invalid_response:'invalid',
                redirect_refused:'rejected',invalid_report:'rejected',not_found:'rejected',unavailable:'unavailable',
                rate_limited:'busy',storage_failed:'io',storage_invalid:'io'})[code]||'unknown',
            httpStatus:error&&error.httpStatus,errno:error&&error.networkCode});
    }
    function cancelHidden(){if(working&&activeScreen&&!visible(activeScreen))visibilityEpoch++;if(request&&requestScreen&&!visible(requestScreen))request.cancel();}
    SCREENS.forEach(screen=>{guards[screen]=watchScreen(ctx,screen,cancelHidden);});
    function bind(id,screen,action){ctx.ui.onClick(id,()=>{if(!visible(screen)||working)return;return Promise.resolve().then(()=>{if(!visible(screen)||working)return;return action();}).catch(error=>{if(!visible(screen))return;note(screen==='REPORT_SETTINGS'?'REPORT_CONFIG_STATUS':screen==='REPORT_PREVIEW'?'REPORT_NOTICE':'REPORT_DETAIL_STATUS',error);});});}
    async function run(screen,pending){request=pending;requestScreen=screen;try{return await pending.result;}finally{if(request===pending){request=null;requestScreen=null;}}}
    function row(){return data.snapshot().reports.find(value=>value.id===selected);}
    function renderPreview(){
        if(!preview)return;
        const lines=[];[preview.notice,'Title: '+preview.title,'Body:',preview.body].join('\n').split('\n').forEach(line=>{if(!line)lines.push('');else for(let start=0;start<line.length;start+=65)lines.push(line.slice(start,start+65));});
        const total=Math.max(1,Math.ceil(lines.length/5));page=Math.max(0,Math.min(page,total-1));if(page===total-1)seenLast=true;
        text('REPORT_PAGE','Public preview · '+(page+1)+' / '+total);
        for(let i=0;i<5;i++)text('REPORT_LINE_'+i,lines[page*5+i]||'');
        text('REPORT_NOTICE','Sending creates a PUBLIC issue in jmwhelan/Fitviewer. Review all pages.');
        ctx.ui.enabled('REPORT_PREV',page>0);ctx.ui.enabled('REPORT_NEXT',page+1<total);
        ctx.ui.enabled('REPORT_SAVE',seenLast&&!!transport);ctx.ui.enabled('REPORT_SEND',seenLast&&!!transport);
    }
    function detail(){
        const value=row();if(!value)return;
        text('REPORT_DETAIL_STATUS',value.state==='created'?'Created issue #'+value.issueNumber+' · https://github.com/jmwhelan/Fitviewer/issues/'+value.issueNumber:messages[value.state]);
        text('REPORT_RETRY','Send approved report');
        const account=data.snapshot().enrollment,owns=account&&(!value.installation||value.installation===account.id);
        ctx.ui.enabled('REPORT_RETRY',!!transport&&!!owns&&!!value.json&&['saved','not_found','reserved'].includes(value.state));
        ctx.ui.enabled('REPORT_CHECK',!!transport&&!!owns&&!!value.installation);
        ctx.ui.enabled('REPORT_REVIEW',!!value.json);ctx.ui.enabled('REPORT_CANCEL',!!value.json);
    }
    function list(){
        const rows=data.snapshot().reports.slice().reverse(),total=Math.max(1,Math.ceil(rows.length/5));listPage=Math.max(0,Math.min(listPage,total-1));listRows=rows.slice(listPage*5,listPage*5+5);
        text('REPORT_PENDING_PAGE','Saved reports · '+(listPage+1)+' / '+total);
        for(let i=0;i<5;i++){const value=listRows[i];text('REPORT_PENDING_'+i,value?(value.state==='created'?'Issue #'+value.issueNumber:value.state.replace(/_/g,' '))+' · '+value.id.slice(0,8):'');ctx.ui.enabled('REPORT_PENDING_'+i,!!value);}
        ctx.ui.enabled('REPORT_PENDING_PREV',listPage>0);ctx.ui.enabled('REPORT_PENDING_NEXT',listPage+1<total);
    }
    function settings(){const value=data.snapshot();text('REPORT_CONFIG_STATUS',!transport?'Reporting service setup is pending.':value.enrollment?'Enrolled until '+new Date(value.enrollment.expiresAt*1000).toISOString().slice(0,10):'Enroll this installation to send approved reports.');text('REPORT_FINGERPRINT',value.pairing?'Compare full pairing fingerprint: '+value.pairing.id:'No pending enrollment.');}
    async function send(screen){
        const value=row(),account=data.snapshot().enrollment;
        if(!transport)throw new Error('reporting_not_configured');
        if(!account||account.expiresAt<=Math.floor(Date.now()/1000))throw new Error('enrollment_required');
        if(value.installation&&value.installation!==account.id)throw new Error('enrollment_changed');
        if(!value.json||!['saved','not_found','reserved'].includes(value.state))return;
        if(Date.now()-value.createdAt>7*86400000){await data.expire();throw new Error('expired');}
        working=true;activeScreen=screen;const epoch=visibilityEpoch;
        try{
            await data.update(value.id,{state:'sending',installation:account.id});
            if(!visible(screen)||epoch!==visibilityEpoch){await data.update(value.id,{state:'uncertain'});return;}
            try{const result=await run(screen,transport.send(value.json,account.credential));await data.update(value.id,result);}
            catch(error){await data.update(value.id,{state:'uncertain'});throw error;}
        }finally{working=false;if(visible(screen))detail();}
    }
    async function save(andSend){
        if(!preview||!seenLast||!transport)return;
        working=true;activeScreen='REPORT_PREVIEW';const epoch=visibilityEpoch;let saved;
        try{saved=await data.add(preview);}finally{working=false;}
        selected=saved;
        if(!visible('REPORT_PREVIEW')||epoch!==visibilityEpoch)return;
        if(andSend)await send('REPORT_PREVIEW');
        if(visible('REPORT_PREVIEW')){ctx.ui.open('REPORT_DETAIL');detail();}
    }
    ctx.ui.onClick('LOG_REPORT_SETTINGS',()=>{if(closed||!ctx.ui.isVisible('LOGS')||!ctx.ui.hasFocus('LOGS'))return;ctx.ui.open('REPORT_SETTINGS');return data.ready.then(()=>{if(visible('REPORT_SETTINGS'))settings();});});
    bind('REPORT_PREV','REPORT_PREVIEW',()=>{page--;renderPreview();});bind('REPORT_NEXT','REPORT_PREVIEW',()=>{page++;renderPreview();});
    bind('REPORT_SAVE','REPORT_PREVIEW',()=>save(false));bind('REPORT_SEND','REPORT_PREVIEW',()=>save(true));
    bind('REPORT_PREVIEW_CANCEL','REPORT_PREVIEW',()=>{preview=null;ctx.ui.open('LOG_VIEWER');});
    bind('REPORT_PENDING_OPEN','REPORT_SETTINGS',async()=>{await data.expire();listPage=0;list();ctx.ui.open('REPORT_PENDING');});
    bind('REPORT_PENDING_PREV','REPORT_PENDING',()=>{listPage--;list();});bind('REPORT_PENDING_NEXT','REPORT_PENDING',()=>{listPage++;list();});
    for(let i=0;i<5;i++)bind('REPORT_PENDING_'+i,'REPORT_PENDING',()=>{if(!listRows[i])return;selected=listRows[i].id;ctx.ui.open('REPORT_DETAIL');detail();});
    bind('REPORT_RETRY','REPORT_DETAIL',()=>send('REPORT_DETAIL'));
    bind('REPORT_CHECK','REPORT_DETAIL',async()=>{
        const value=row(),account=data.snapshot().enrollment;if(!transport||!value||!account||value.installation!==account.id)throw new Error('enrollment_changed');
        working=true;activeScreen='REPORT_DETAIL';
        try{const result=await run('REPORT_DETAIL',transport.status(value.id,account.credential));await data.update(value.id,result);}
        catch(error){if(error.code==='not_found')await data.update(value.id,{state:'not_found'});else throw error;}
        finally{working=false;if(visible('REPORT_DETAIL'))detail();}
    });
    bind('REPORT_CANCEL','REPORT_DETAIL',async()=>{await data.cancel(selected);detail();});
    bind('REPORT_REVIEW','REPORT_DETAIL',()=>{const value=row();if(!value||!value.json)return;const report=require('./report-contract').parse(value.json),issue=require('./report-contract').format(report);preview={report,json:value.json,sha256:value.sha256,title:issue.title,body:issue.body,notice:'PUBLIC issue in jmwhelan/Fitviewer.'};page=0;seenLast=false;renderPreview();ctx.ui.open('REPORT_PREVIEW');});
    bind('REPORT_ENROLL','REPORT_SETTINGS',async()=>{
        if(!transport)throw new Error('reporting_not_configured');
        const proof=crypto.randomBytes(32).toString('hex'),credential=crypto.randomBytes(32).toString('hex');
        working=true;activeScreen='REPORT_SETTINGS';
        try{const result=await run('REPORT_SETTINGS',transport.begin(proof,credential));if(!visible('REPORT_SETTINGS'))return;await data.pair({id:result.pairingId,expiresAt:result.expiresAt,proof,credential});settings();}
        finally{working=false;}
    });
    bind('REPORT_PAIR_CHECK','REPORT_SETTINGS',async()=>{
        const pending=data.snapshot().pairing;if(!transport||!pending||pending.expiresAt<=Math.floor(Date.now()/1000))throw new Error('enrollment_required');
        if(Date.now()-lastPoll<10000)return;lastPoll=Date.now();working=true;activeScreen='REPORT_SETTINGS';
        try{const result=await run('REPORT_SETTINGS',transport.pairing(pending.id,pending.proof));if(result.state==='approved')await data.enroll({id:pending.id,credential:pending.credential,expiresAt:result.credentialExpiresAt});if(visible('REPORT_SETTINGS')){settings();if(result.state==='pending')text('REPORT_CONFIG_STATUS','Waiting for owner approval.');}}
        finally{working=false;}
    });
    bind('REPORT_FORGET','REPORT_SETTINGS',async()=>{await data.enroll(null);settings();text('REPORT_CONFIG_STATUS','Local credential removed. Owner must revoke it server-side.');});
    ctx.app.on('shutdown',()=>{closed=true;if(request)request.cancel();preview=null;});
    return {
        async select(event){
            if(closed||working||!event||event.level!=='error'||!ctx.ui.isVisible('LOG_VIEWER')||!ctx.ui.hasFocus('LOG_VIEWER'))return;
            working=true;activeScreen='LOG_VIEWER';const epoch=visibilityEpoch;
            try{const values=await Promise.all([capture(log,event.id,'unknown'),data.ready]);const value=values[0];if(epoch!==visibilityEpoch||!visible('LOG_VIEWER'))return;
                const existing=data.snapshot().reports.find(row=>row.eventId===event.id);
                if(existing){selected=existing.id;preview=null;ctx.ui.open('REPORT_DETAIL');detail();return;}
                preview=value;selected=null;page=0;seenLast=false;renderPreview();ctx.ui.open('REPORT_PREVIEW');}
            catch(error){text('LOG_PAGE','Report preview unavailable. Log identity/storage must be available.');}
            finally{working=false;}
        },data
    };
}
module.exports={startReporting};
