import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metric,parser} from '../tools/metrics.mjs';
test('metric filtering preserves provider timing and discards headers, logs, query and report identifiers',()=>{
 const value=metric({eventTimestamp:123,cpuTime:3,wallTime:500,outcome:'ok',logs:[{message:['SECRET']}],event:{request:{url:'https://example.test/v1/reports/'+'a'.repeat(32)+'?secret=SECRET',headers:{authorization:'Bearer SECRET'}},response:{status:200}}});
 assert.deepEqual(value,{at:123,cpuMs:3,wallMs:500,outcome:'ok',path:'/v1/reports/:id',status:200});assert(!JSON.stringify(value).includes('SECRET'));assert.equal(metric({outcome:'ok'}).cpuMs,null);assert.equal(metric({event:{request:{url:'https://example.test/SECRET'}}}).path,'other');
});
test('tail framing handles split events, braces in strings and non-JSON startup messages',()=>{
 const rows=[],feed=parser(value=>rows.push(value));const text='Connected\n'+JSON.stringify({outcome:'ok',cpuTime:2,wallTime:20,eventTimestamp:1,logs:['SECRET { \\" }']})+'\n'+JSON.stringify({outcome:'ok',cpuTime:4});
 for(let i=0;i<text.length;i+=3)feed(text.slice(i,i+3));assert.equal(rows.length,2);assert.equal(rows[0].cpuMs,2);assert.equal(rows[1].cpuMs,4);assert(!JSON.stringify(rows).includes('SECRET'));
});
