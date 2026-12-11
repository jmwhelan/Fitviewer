'use strict';
const https=require('https');
const {URL}=require('url');
function endpoint(value){
    let url;try{url=new URL(value);}catch(error){throw new Error('reporting_not_configured');}
    if(url.protocol!=='https:'||! /^[a-z0-9][a-z0-9.-]*\.workers\.dev$/.test(url.hostname)||url.username||url.password||url.port||url.search||url.hash||url.pathname!=='/')throw new Error('reporting_not_configured');
    return url.origin;
}
function client(value,options={}){
    const base=new URL(endpoint(value)),request=options.request||https.request;
    const timeout=options.timeoutMs===undefined?20000:options.timeoutMs;
    if(!Number.isInteger(timeout)||timeout<1||timeout>20000)throw new Error('invalid_timeout');
    function run(path,body,credential,validate){
        let req,res,finish,networkCode,network;
        const result=new Promise((resolve,reject)=>{
            let done=false;
            const timer=setTimeout(()=>finish('timeout'),timeout);
            finish=(code,value)=>{
                if(done)return;done=true;clearTimeout(timer);if(network)network.cancel();if(res)res.destroy();if(req)req.destroy();
                if(code){const error=new Error(code);error.code=code;
                    if(networkCode)error.networkCode=networkCode;
                    if(res&&Number.isInteger(res.statusCode)&&res.statusCode>=100&&res.statusCode<=599)error.httpStatus=res.statusCode;
                    reject(error);}else resolve(value);
            };
            try{
                const text=body===undefined?null:JSON.stringify(body);
                network=options.network?options.network():null;
                const connection=network?{lookup:network.lookup}:{};
                req=request(Object.assign({hostname:base.hostname,port:443,path,method:text===null?'GET':'POST',agent:false,secureProtocol:'TLSv1_2_method',rejectUnauthorized:true,
                    headers:Object.assign({Accept:'application/json'},text===null?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(text)},credential?{Authorization:'Bearer '+credential}:{})},connection),response=>{
                    res=response;res.on('error',()=>finish('network'));res.on('aborted',()=>finish('network'));
                    if(!res.socket||res.socket.authorized!==true||res.socket.getProtocol()!=='TLSv1.2')return finish('tls_failed');
                    if(res.statusCode>=300&&res.statusCode<400)return finish('redirect_refused');
                    if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')return finish('invalid_response');
                    if(!/^application\/json(?:;|$)/i.test(res.headers['content-type']||''))return finish('invalid_response');
                    let size=0;const chunks=[];
                    res.on('data',chunk=>{if(done)return;size+=chunk.length;if(size>4096)return finish('too_large');chunks.push(chunk);});
                    res.on('end',()=>{
                        if(done)return;let value;
                        try{const raw=Buffer.concat(chunks,size),str=raw.toString('utf8');if(!Buffer.from(str).equals(raw))return finish('invalid_response');value=JSON.parse(str);}catch(error){return finish('invalid_response');}
                        if(res.statusCode>=400)return finish(({401:'enrollment_required',404:'not_found',409:'report_conflict',413:'too_large',422:'invalid_report',429:'rate_limited',503:'unavailable'})[res.statusCode]||'unavailable');
                        if(![200,201,202].includes(res.statusCode))return finish('invalid_response');
                        try{if(!validate(value))return finish('invalid_response');}catch(error){return finish('invalid_response');}
                        finish(null,value);
                    });
                });
                req.on('error',error=>{
                    if(['ENOTFOUND','EAI_AGAIN','EACCES','EPERM','EHOSTUNREACH','ENETUNREACH','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE'].includes(error.code))networkCode=error.code;
                    finish(/CERT|TLS|SSL|EPROTO/.test(error.code||'')?'tls_failed':'network');
                });
                req.end(text||undefined);
            }catch(error){finish('network');}
        });
        return {result,cancel:()=>finish('cancelled')};
    }
    const keys=(value,list)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===list.sort().join(',');
    const id=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
    const secret=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
    const time=value=>Number.isSafeInteger(value)&&value>0&&value<=253402300799;
    function status(value,reportId){return keys(value,['schemaVersion','reportId','state'].concat(value&&value.state==='created'?['issueNumber']:[]))&&value.schemaVersion===1&&value.reportId===reportId&&['reserved','in_flight','uncertain','created','needs_review'].includes(value.state)&&(value.state!=='created'||Number.isSafeInteger(value.issueNumber)&&value.issueNumber>0);}
    return {
        begin(proof,credential){if(!secret(proof)||!secret(credential)||proof===credential)throw new Error('invalid_pairing');return run('/v1/pairings',{schemaVersion:1,proof,credential},null,value=>keys(value,['schemaVersion','pairingId','expiresAt'])&&value.schemaVersion===1&&id(value.pairingId)&&time(value.expiresAt));},
        pairing(pairingId,proof){if(!id(pairingId)||!secret(proof))throw new Error('invalid_pairing');return run('/v1/pairings/status',{schemaVersion:1,pairingId,proof},null,value=>keys(value,['schemaVersion','state'].concat(value&&value.state==='approved'?['credentialExpiresAt']:[]))&&value.schemaVersion===1&&['pending','approved'].includes(value.state)&&(value.state!=='approved'||time(value.credentialExpiresAt)));},
        send(json,credential){if(credential!==undefined&&!secret(credential))throw new Error('invalid_pairing');const report=require('./report-contract').parse(json);return run('/v1/reports',report,credential,value=>status(value,report.reportId));},
        status(reportId,credential){if(!id(reportId)||(credential!==undefined&&!secret(credential)))throw new Error('invalid_pairing');return run('/v1/reports/'+reportId,undefined,credential,value=>status(value,reportId));}
    };
}
module.exports={client,endpoint};
