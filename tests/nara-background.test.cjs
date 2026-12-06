const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
function setup({permission=true,ok=true}={}) {
  const calls=[];
  const context=vm.createContext({URL,AbortSignal,Uint8Array,Map,Number,String,Promise,Error,
    digest:async s=>s,btoa:s=>Buffer.from(s,'binary').toString('base64'),
    chrome:{runtime:{id:'test',getURL:path=>'chrome-extension://test/'+path},permissions:{contains:async()=>permission}},
    fetch:async(url,options)=>{calls.push({url,options});return {ok,status:ok?200:503,headers:{get:key=>({'content-type':'audio/wav','content-length':'4','x-nara-duration':'1.5'}[key])},arrayBuffer:async()=>new Uint8Array([82,73,70,70]).buffer,json:async()=>({ok:true,service:'udemy-nara'})};}});
  vm.runInContext(fs.readFileSync(require.resolve('../nara-background.js'),'utf8'),context);
  const sender={id:'test',url:'https://www.udemy.com/course/lesson'};
  return {calls,send(message,from=sender){return new Promise(resolve=>{if(!context.naraMessage(message,from,resolve))resolve(false);});}};
}
test('local Nara accepts only trusted lesson/popup requests and the fixed loopback destination',async()=>{
  const app=setup();const message={type:'NARA_SPEAK',voice:'thazin',text:'မြန်မာစာ',url:'https://evil.test'};
  assert.equal(await app.send(message,{id:'test',url:'https://evil.test'}),false);
  assert.equal(await app.send(message,{id:'other',url:'https://www.udemy.com/course/lesson'}),false);
  assert.equal((await app.send({...message,voice:'../path'})).ok,false);
  assert.equal((await app.send({...message,text:'x'.repeat(4001)})).ok,false);
  const result=await app.send(message);assert.equal(result.ok,true);assert.equal(result.seconds,1.5);
  assert.equal(app.calls.length,1);assert.equal(app.calls[0].url,'http://127.0.0.1:8766/synthesize');
  assert.equal(app.calls[0].options.credentials,'omit');assert.equal(app.calls[0].options.redirect,'error');
});
test('Nara permission failures do not contact the service, and duplicate in-flight clips are coalesced',async()=>{
  const message={type:'NARA_SPEAK',voice:'thazin',text:'မင်္ဂလာပါ'};
  const blocked=setup({permission:false});assert.equal((await blocked.send(message)).ok,false);assert.equal(blocked.calls.length,0);
  const app=setup();const result=await Promise.all([app.send(message),app.send(message)]);
  assert.ok(result.every(r=>r.ok));assert.equal(app.calls.length,1);
  const failed=setup({ok:false});assert.match((await failed.send(message)).error,/503/);
});
