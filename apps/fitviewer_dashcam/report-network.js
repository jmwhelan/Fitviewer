'use strict';
// MGU uplink deliberately leaves the OEM system resolver unchanged.
// Read only this app's lease; never change DNS, routes or Wi-Fi configuration.
const fs=require('fs'),dns=require('dns'),net=require('net');
function network(leaseFile,options={}){
    let cancelled=false,resolver=null;
    const failure=code=>{const error=new Error('Reporting network unavailable');error.code=code;return error;};
    function lookup(hostname,settings,callback){
        if(typeof settings==='function'){callback=settings;settings={};}
        let done=false;
        function finish(error,addresses){
            if(done||cancelled)return;done=true;
            if(error)return callback(failure(['ENOTFOUND','EAI_AGAIN','ECANCELLED'].includes(error.code)?error.code:'EHOSTUNREACH'));
            if(!Array.isArray(addresses)||!addresses.length||!addresses.every(net.isIPv4))return callback(failure('ENOTFOUND'));
            if(settings&&settings.all)return callback(null,addresses.map(address=>({address,family:4})));
            callback(null,addresses[0],4);
        }
        fs.open(leaseFile,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0), (error,fd)=>{
            if(error)return finish(failure('EHOSTUNREACH'));
            const close=()=>fs.close(fd,()=>{});
            fs.fstat(fd,(error,info)=>{
                if(error||!info.isFile()||info.size<2||info.size>8192){close();return finish(failure('EHOSTUNREACH'));}
                const body=Buffer.alloc(8193);
                fs.read(fd,body,0,body.length,0,(error,length)=>{
                    close();if(cancelled)return;
                    if(error||length>8192)return finish(failure('EHOSTUNREACH'));
                    try{
                        const lease=JSON.parse(body.slice(0,length).toString('utf8'));
                        if(!lease||!Array.isArray(lease.dns)||!lease.dns.length||lease.dns.length>4||!lease.dns.every(net.isIPv4))return finish(failure('EHOSTUNREACH'));
                        resolver=options.resolver?options.resolver():new dns.Resolver();
                        resolver.setServers(lease.dns);
                        resolver.resolve4(hostname,finish);
                    }catch(error){finish(failure('EHOSTUNREACH'));}
                });
            });
        });
    }
    return {lookup,cancel(){cancelled=true;if(resolver&&typeof resolver.cancel==='function')resolver.cancel();}};
}
module.exports={network};
