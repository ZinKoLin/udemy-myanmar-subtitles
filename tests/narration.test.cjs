const {test} = require('node:test');
const assert = require('node:assert/strict');
const {create,groupCues,captionPages,captionPage,pronounce} = require('../narration.js');
const flush = () => new Promise(r=>setImmediate(r));
const cues = [{start:0,end:2},{start:3,end:6},{start:8,end:10},{start:12,end:14},{start:16,end:18}];
const texts = new Map(cues.map((_,i)=>[i,'စာတန်း '+i]));
function fixture(request = async()=>({ok:true,audio:'wav',seconds:4})) {
  const clips=[],disposed=[],notices=[],requests=[],timers=new Set();
  const voice = create({request(text,name){requests.push({text,name});return request(text,name);},
    makeAudio(){const a={paused:true,ended:false,currentTime:0,plays:0,pause(){this.paused=true;},play(){this.paused=false;this.plays++;return Promise.resolve();},finish(){this.ended=true;this.paused=true;this.onended?.();}};clips.push(a);return a;},
    disposeAudio(a){a.pause();disposed.push(a);},status(s){notices.push(s);},schedule(fn){timers.add(fn);return fn;},unschedule(fn){timers.delete(fn);}});
  const video={currentTime:0.5,paused:true,muted:false,playbackRate:1,pause(){this.paused=true;voice.pause(this);},play(){this.paused=false;return Promise.resolve();}};
  return {voice,video,clips,disposed,notices,requests,timers,fireBoundary(){const fn=[...timers][0];assert.ok(fn);timers.delete(fn);fn();},tick(){voice.tick(video,cues,texts);}};
}
const enabled = {narrationEnabled:true,narrationVoice:'thazin',narrationMuteOriginal:true};
test('short adjacent captions become one speech segment with exact outer timestamps and unchanged originals',()=>{
  const original=[{start:0.12,end:1.5,text:'a'},{start:1.6,end:3,text:'b'},{start:3,end:6.2,text:'c.'},{start:6.2,end:8,text:'d'}];
  const snapshot=JSON.stringify(original), mm=new Map([[0,'ပထမ'],[1,'ဒုတိယ'],[2,'တတိယ။'],[3,'နောက်တစ်စု']]);
  const g=groupCues(original,mm);
  assert.equal(g.cues.length,2);assert.equal(g.cues[0].start,0.12);assert.equal(g.cues[0].end,6.2);
  assert.equal(g.texts.get(0),'ပထမ ဒုတိယ တတိယ။');assert.equal(g.cues[1].start,6.2);
  assert.equal(JSON.stringify(original),snapshot);assert.equal(mm.size,4);
});
test('caption grouping respects silence, overlaps, sentence ends and readable text limits',()=>{
  for(const next of [{start:2,end:3},{start:0.8,end:2},{start:1,end:17}]){
    assert.equal(groupCues([{start:0,end:1},next],new Map([[0,'က'],[1,'ခ']])).cues.length,2);
  }
  assert.equal(groupCues([{start:0,end:2},{start:2,end:4},{start:4,end:6}],new Map([[0,'က'],[1,'ပြီးပြီ။'],[2,'ခ']])).cues[0].end,4);
  assert.equal(groupCues([{start:0,end:1},{start:1,end:2}],new Map([[0,'က'.repeat(300)],[1,'ခ'.repeat(300)]])).cues.length,2);
});
test('speech groups continue an unfinished long cue but stop at a complete sentence',()=>{
  const c=[{start:0,end:6},{start:6,end:7},{start:7,end:9},{start:9,end:11}];
  const g=groupCues(c,new Map([[0,'ဝါကျအစ'],[1,'အလယ်'],[2,'ပြီးပြီ။'],[3,'အသစ်']]));
  assert.equal(g.cues[0].end,9);assert.equal(g.cues[0].lastIndex,2);
  assert.equal(g.cues[1].start,9);
  assert.equal(groupCues(c,new Map([[0,'ပြီးပြီ။'],[1,'အလယ်'],[2,'ပြီးပြီ။'],[3,'အသစ်']])).cues[0].end,6);
});
test('source sentence continuity joins translated fragments even when each translation has a full stop',()=>{
  const c=[{start:0,end:6,text:'This sentence continues with'},{start:6,end:7,text:'a short tail.'},{start:7,end:12,text:'A separate sentence.'}];
  const m=new Map([[0,'ပထမအပိုင်း။'],[1,'ဆက်သောအပိုင်း။'],[2,'နောက်ဝါကျ။']]);
  const g=groupCues(c,m);
  assert.equal(g.cues.length,2);assert.equal(g.cues[0].start,0);assert.equal(g.cues[0].end,7);
  assert.equal(g.texts.get(0),'ပထမအပိုင်း။ ဆက်သောအပိုင်း။');assert.equal(g.cues[1].start,7);
  assert.deepEqual(g.cues.flatMap(x=>Array.from({length:x.lastIndex-x.firstIndex+1},(_,i)=>x.firstIndex+i)),[0,1,2]);
});
test('tiny greetings join the next complete sentence without changing the outer original timing',()=>{
  const c=[{start:0.24,end:0.66,text:'Hello.'},{start:0.69,end:8.1,text:'Have you ever dreamed,'},{start:8.1,end:9.54,text:'but do not know where to start.'}];
  const g=groupCues(c,new Map([[0,'မင်္ဂလာပါ။'],[1,'စိတ်ကူးဖူးပါသလား၊'],[2,'ဘယ်ကစရမလဲ။']]));
  assert.equal(g.cues.length,1);assert.equal(g.cues[0].start,0.24);assert.equal(g.cues[0].end,9.54);
});
test('two-line pages retain every grapheme and select only the current cue page',()=>{
  const text='မြန်မာစာတန်းအရှည်ကို အချိန်အလိုက် အပြည့်အစုံပြသပါမည်။';
  const count=s=>Array.from(new Intl.Segmenter('my',{granularity:'grapheme'}).segment(s)).length;
  const pages=captionPages(text,8,count);
  assert.ok(pages.length>1);
  for(const p of pages){assert.ok(p.split('\n').length<=2);for(const line of p.split('\n'))assert.ok(count(line)<=8);}
  assert.equal(pages.join('').replace(/\s/g,''),text.replace(/\s/g,''));
  assert.equal(captionPage(pages,10,10,20),pages[0]);
  assert.equal(captionPage(pages,20,10,20),pages.at(-1));
  assert.equal(captionPage(pages,10,10,20,true),pages.at(-1));
});
test('two upcoming speech groups are prefetched once without playing early',async()=>{
  const f=fixture();f.voice.configure(enabled);f.tick();await flush();
  f.video.paused=false;f.tick();await flush();
  assert.deepEqual(f.requests.map(r=>r.text),[texts.get(0),texts.get(1),texts.get(2)]);
  f.tick();await flush();assert.equal(f.requests.length,3);assert.equal(f.clips[1].plays,0);assert.equal(f.clips[2].plays,0);
});
test('pronunciation changes only complete literal terms, once, and never modifies display strings',()=>{
  const original='Python python Pythonic AWS API APIs C++';
  const dictionary='Python=ပိုင်သွန်\nAWS=အေ ဒဗလျူ အက်စ်\nAPI=အေ ပီ အိုင်\nC++=စီ ပလပ် ပလပ်\ninvalid';
  assert.equal(pronounce(original,dictionary),'ပိုင်သွန် ပိုင်သွန် Pythonic အေ ဒဗလျူ အက်စ် အေ ပီ အိုင် APIs စီ ပလပ် ပလပ်');
  assert.equal(original,'Python python Pythonic AWS API APIs C++');
  assert.equal(pronounce('AWS','AWS=API\nAPI=အေ ပီ အိုင်'),'API');
  assert.equal(pronounce('AWS',''),'အေ ဒဗလျူ အက်စ်');assert.equal(pronounce('AWS','AWS=$&'),'$&');
});
test('technical abbreviations spell letters and digits while pronouns and ordinary words stay intact',()=>{
  assert.equal(pronounce('IT Egs EBS EC2 S3 API',''),'အိုင် တီ အီး ဂျီ အက်စ် အီး ဘီ အက်စ် အီး စီ တူး အက်စ် သရီး အေ ပီ အိုင်');
  assert.equal(pronounce('It is in IT; it itself benefits APIs and Pythonic code.',''),'It is in အိုင် တီ; it itself benefits APIs and Pythonic code.');
  assert.equal(pronounce('ITနယ်ပယ်နဲ့ AWSမှာ APIကို သုံးတယ်။',''),'အိုင် တီနယ်ပယ်နဲ့ အေ ဒဗလျူ အက်စ်မှာ အေ ပီ အိုင်ကို သုံးတယ်။');
  assert.equal(pronounce('IT EBS','IT=စိတ်ကြိုက်\nEBS=API'),'စိတ်ကြိုက် API');
});
test('speech requests use expanded abbreviations without changing original subtitle text',async()=>{
  const f=fixture();f.voice.configure(enabled);
  const original=new Map([[0,'IT နဲ့ Egs EC2']]);
  f.voice.tick(f.video,[{start:0,end:2}],original);await flush();
  assert.equal(f.requests[0].text,'အိုင် တီ နဲ့ အီး ဂျီ အက်စ် အီး စီ တူး');
  assert.equal(original.get(0),'IT နဲ့ Egs EC2');
});
test('speed changes preserve current speech position and highlighting follows audio, never the video clock',async()=>{
  const f=fixture();f.voice.configure({...enabled,narrationRate:0.9});
  const g=groupCues([{start:0,end:1},{start:1,end:2}],new Map([[0,'aa'],[1,'bb']]));
  f.voice.tick(f.video,g.cues,g.texts);await flush();f.video.paused=false;f.voice.tick(f.video,g.cues,g.texts);await flush();
  assert.equal(f.clips[0].playbackRate,0.9);assert.equal(f.voice.spokenIndex(),0);
  f.clips[0].currentTime=3;assert.equal(f.voice.spokenIndex(),1);
  f.voice.configure({...enabled,narrationRate:1.1});assert.equal(f.clips[0].currentTime,3);assert.equal(f.clips[0].playbackRate,1.1);
  f.video.pause();assert.equal(f.voice.spokenIndex(),-1);assert.equal(f.clips[0].plays,1);
});
test('a new lesson releases all old speech and late endings cannot resume or highlight the new video',async()=>{
  const f=fixture();f.voice.configure(enabled);f.tick();await flush();f.video.paused=false;f.tick();await flush();
  f.video.currentTime=1.95;f.fireBoundary();const old=f.clips[0];
  const next={...f.video,currentTime:0.5,paused:true,play(){this.paused=false;return Promise.resolve();}};
  f.voice.tick(next,cues,texts);await flush();old.finish();await flush();
  assert.equal(next.paused,true);assert.equal(f.voice.spokenIndex(),-1);assert.ok(f.disposed.includes(old));
});
test('prefetch remains bounded across completed group transitions without evicting the current audio',async()=>{
  const f=fixture();f.voice.configure(enabled);
  for(let i=0;i<cues.length;i++){
    f.video.currentTime=cues[i].start+0.1;f.tick();await flush();f.video.paused=false;f.tick();await flush();
    const current=f.clips.find(a=>!a.paused);assert.ok(current);assert.ok(!f.disposed.includes(current));
    assert.ok(f.clips.length-f.disposed.length<=3);current.finish();await flush();
  }
  assert.equal(f.voice.metrics().requests,cues.length);
});
test('grouped narration continues across inner cue boundaries and holds only at the group end',async()=>{
  const f=fixture();f.voice.configure(enabled);
  const g=groupCues([{start:0,end:1},{start:1,end:2},{start:2,end:4}],new Map([[0,'က'],[1,'ခ'],[2,'ဂ။']]));
  const tick=()=>f.voice.tick(f.video,g.cues,g.texts);
  tick();await flush();f.video.paused=false;tick();await flush();
  f.video.currentTime=1.2;tick();assert.equal(f.video.paused,false);assert.equal(f.clips[0].plays,1);
  f.video.currentTime=3.95;f.fireBoundary();assert.equal(f.video.paused,true);assert.equal(f.voice.heldIndex(),0);
  f.clips[0].finish();await flush();assert.equal(f.video.paused,false);
});
test('narration defaults off and never contacts Nara until enabled',async()=>{
  const f=fixture();f.tick();await flush();assert.equal(f.requests.length,0);
  f.voice.configure(enabled);f.tick();await flush();f.tick();await flush();
  assert.equal(f.clips[0].plays,0);assert.equal(f.video.paused,true);
});
test('audio follows cue time, pauses with video, resumes at its position, seeks and restores original mute',async()=>{
  const f=fixture();f.voice.configure(enabled);f.tick();await flush();
  f.video.paused=false;f.tick();await flush();
  assert.equal(f.clips[0].playbackRate,1);assert.equal(f.clips[0].currentTime,0);
  assert.equal(f.video.muted,true);assert.equal(f.video.currentTime,0.5);
  f.clips[0].currentTime=0.6;f.video.pause();assert.equal(f.clips[0].paused,true);
  f.video.currentTime=1;await f.video.play();f.tick();await flush();
  assert.equal(f.clips[0].currentTime,0.6);assert.equal(f.clips[0].plays,2);
  f.voice.seek(f.video);assert.equal(f.clips[0].paused,true);
  f.video.currentTime=2.5;f.tick();assert.equal(f.clips[0].paused,true);
  f.voice.configure({...enabled,narrationEnabled:false});assert.equal(f.video.muted,false);
  assert.equal(f.disposed.length,f.clips.length);
});
test('cache misses buffer video once; an explicit pause cancels automatic resume',async()=>{
  let complete;const f=fixture(()=>new Promise(r=>complete=r));
  f.voice.configure(enabled);f.video.paused=false;f.tick();await flush();
  assert.equal(f.video.paused,true);f.voice.pause(f.video);
  complete({ok:true,audio:'wav',seconds:2});await flush();f.tick();
  assert.equal(f.video.paused,true);
});
test('late audio cannot play after disabling or changing lessons and the clip cache stays bounded',async()=>{
  let complete;const f=fixture(()=>new Promise(r=>complete=r));
  f.voice.configure(enabled);f.tick();await flush();f.voice.dispose();
  complete({ok:true,audio:'wav',seconds:2});await flush();assert.equal(f.clips.length,0);
  const g=fixture();g.voice.configure(enabled);
  for(const c of cues){g.video.currentTime=c.start+0.1;g.tick();await flush();g.tick();await flush();}
  assert.ok(g.clips.length-g.disposed.length<=3);
  g.voice.reset();assert.equal(g.disposed.length,g.clips.length);
});
test('Nara failure reports an error, resumes buffered video and never leaves it muted',async()=>{
  const f=fixture(async()=>({ok:false,error:'Start Nara'}));f.voice.configure(enabled);
  f.video.paused=false;f.tick();await flush();f.tick();await flush();
  assert.ok(f.notices.includes('Start Nara'));assert.equal(f.video.paused,false);assert.equal(f.video.muted,false);
});

test('short cues hold video and keep their text until all speech finishes at natural speed',async()=>{
  const f=fixture();f.voice.configure(enabled);f.tick();await flush();
  f.video.paused=false;f.tick();await flush();
  f.video.currentTime=1.95;f.fireBoundary();
  assert.equal(f.video.paused,true);assert.equal(f.clips[0].paused,false);
  assert.equal(f.clips[0].playbackRate,1);assert.equal(f.voice.heldIndex(),0);
  f.tick();assert.equal(f.voice.heldIndex(),0);assert.equal(f.clips[0].paused,false);
  f.clips[0].finish();await flush();
  assert.equal(f.voice.heldIndex(),-1);assert.equal(f.video.paused,false);
  assert.equal(f.video.currentTime,1.95);
});

test('seeking or disabling during a speech hold never resumes old playback when its audio ends',async()=>{
  for(const action of ['seek','disable']){
    const f=fixture();f.voice.configure(enabled);f.tick();await flush();f.video.paused=false;f.tick();await flush();
    f.video.currentTime=1.95;f.fireBoundary();
    if(action==='seek')f.voice.seek(f.video);else f.voice.configure({...enabled,narrationEnabled:false});
    f.clips[0].finish();await flush();assert.equal(f.video.paused,true);assert.equal(f.voice.heldIndex(),-1);
  }
});

test('delayed boundary timers still finish the old cue instead of discarding or accelerating it',async()=>{
  const f=fixture();f.voice.configure(enabled);f.tick();await flush();f.video.paused=false;f.tick();await flush();
  f.video.currentTime=3.1;f.tick();
  assert.equal(f.video.paused,true);assert.equal(f.voice.heldIndex(),0);assert.equal(f.clips[0].paused,false);
  f.clips[0].finish();await flush();f.tick();await flush();
  assert.equal(f.video.paused,false);assert.equal(f.clips[1].playbackRate,1);assert.equal(f.clips[1].currentTime,0);
});
