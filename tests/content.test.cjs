const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../core.js');
const flush = () => new Promise(resolve => setImmediate(resolve));

async function page(options = {}) {
  let now = 100000, previewLabel = 'Preview one.mp4', selectedPreview = 'Preview one', activeVideo, savedVideo, previewOpen=true, resourceObserver;
  const previewPlayerNode = {closest:()=>previewDialog,getAttribute: name => name === 'aria-label' ? previewLabel : null};
  const previewDialog = {querySelector: selector => selector.includes('media-player-container') ? previewPlayerNode : {textContent:selectedPreview}};
  const nodes = [], documentEvents = {}, timers = [], downloads = [], fetched = []; let captionWrites = 0;
  class Element {
    constructor(tag) { this.tag = tag; this.textContent = ''; this.style = {}; this.dataset = {}; this.handlers = {}; this.attributes = {}; this.children = []; this.offsetHeight = 20; nodes.push(this); }
    append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
    attachShadow() { return this.shadowRoot = new Element('shadow'); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, handler) { this.handlers[name] = handler; }
    focus() {}
    click() {}
    remove() {}
    closest(selector) { return options.preview && selector === '[role="dialog"]' ? previewDialog : null; }
    querySelectorAll() { return []; }
    get textContent() { return this._text || ''; }
    set textContent(value) { this._text = value; if (this.className === 'burmese') captionWrites++; }
    getBoundingClientRect() { return { top: 0, left: 0, width: 640, height: 360, bottom: 360 }; }
  }
  const video = new Element('video');
  Object.assign(video, { currentSrc: 'lecture.mp4', paused: false, currentTime: 0, textTracks: [{ language: 'en', kind: 'captions', mode: 'hidden', cues: options.trackCues || [
    { startTime: 0.125, endTime: 2, text: 'First' }, { startTime: 3, endTime: 5.75, text: 'Second' }
  ] }], pause() { this.paused = true; } });
  activeVideo = video;
  let interval, state = 'waiting';
  const document = {
    documentElement: new Element('html'), createElement: tag => new Element(tag), createTextNode: text => ({ textContent: text }),
    addEventListener: (name, handler) => { documentEvents[name] = handler; },
    querySelector: selector => options.preview && previewOpen && selector === '[role="dialog"] [data-purpose="media-player-container"]' ? previewPlayerNode : null, querySelectorAll: selector => selector === 'video' && activeVideo ? [activeVideo] : selector.includes('data-module-args') && options.previewMetadata ? [{getAttribute:()=>JSON.stringify(options.previewMetadata)}] : []
  };
  if (options.preview) { if (!options.previewLiveTrack) video.textTracks = []; video.currentSrc = 'blob:preview-one'; }
  if (options.previewSource) video.currentSrc = options.previewSource;
  if (options.previewHtmlTracks) video.querySelectorAll = selector => selector === 'track' ? options.previewHtmlTracks : [];
  if (options.coursera) {
    video.textTracks = [];
    video.querySelectorAll = () => [{ srclang: 'en', label: 'English', src: '/api/subtitleAssetProxy.v1/english?fileExtension=vtt' }];
  }
  class TestURL extends URL { static createObjectURL(blob) { downloads.push(blob); return 'blob:download'; } static revokeObjectURL() {} }
  const requests = [], resources = options.resources || [];
  const fullCaption = options.fullCaptionText || require('../browser-core.js').toSrt((options.trackCues?.length ? options.trackCues : [{startTime:0.125,endTime:2,text:'First'},{startTime:3,endTime:5.75,text:'Second'}]).map(c=>({start:c.startTime,end:c.endTime,text:c.text})));
  const pageLocation = { hostname: options.coursera ? 'www.coursera.org' : 'www.udemy.com', href: 'https://www.coursera.org/learn/test/lecture/one/introduction', pathname: options.coursera ? '/learn/test/lecture/one/introduction' : options.preview ? '/course/test/' : '/course/test/learn/lecture/1' };
  vm.runInNewContext(fs.readFileSync(require.resolve('../content.js'), 'utf8'), {
    SubtitleCore: core, BrowserSubtitleCore: require('../browser-core.js'), CourseraSubtitleSource: require('../coursera-core.js'), NaraNarration: require('../narration.js'), URL: TestURL, Blob, AbortSignal,
    fetch: async (url, init) => { fetched.push({url, init}); if(options.deferFetch && fetched.length===1) await new Promise(resolve=>{options.releaseFetch=resolve;}); return { ok: !options.denied, json:async()=>String(url).includes('/courses/')?{id:123}:{asset:{captions:[{locale_id:'en_US',url:'https://vtt-cf.udemycdn.com/123/en_US/full.vtt'}]}}, text: async () => fullCaption }; },
    PreviewSubtitleSource: require('../preview-core.js'), performance: { getEntriesByType: () => resources, now: () => 100 }, PerformanceObserver: class { constructor(fn){resourceObserver=fn;} observe() {} }, document, window: { addEventListener() {} }, location: pageLocation, Date: class extends Date {static now(){return now;}}, innerHeight: 800, queueMicrotask,
    innerWidth: 1200,
    setInterval(fn) { interval = fn; }, setTimeout(fn, delay) { fn.delay = delay; timers.push(fn); return fn; }, clearTimeout(fn) { const i = timers.indexOf(fn); if (i >= 0) timers.splice(i, 1); },
    chrome: { runtime: { onMessage: { addListener() {} }, async sendMessage(message) {
      requests.push(message);
      if (message.type === 'FETCH_CAPTION' && options.captionFailures > 0) { options.captionFailures--; return {ok:false,error:'Expired caption link'}; }
      if (message.type === 'GET_WIDGET_POSITION') return {ok:true,position:options.widgetPosition};
      if (message.type === 'FETCH_CAPTION') return { ok: true, text: fullCaption };
      if (message.type === 'GET_PREFERENCES') return { ok: true, preferences: { autoTranslate: !!options.autoTranslate, ...options.preferences } };
      if (message.type === 'GET_PROVIDER') return { ok: true, provider: 'browser', browserModel: 'flash-lite' };
      if (message.type === 'WEB_START') return { ok: true, id: 'job' };
      if (message.type === 'WEB_STATUS') return { ok: true, state, texts: ['ပထမ', 'ဒုတိယ'], error: 'Failed' };
      return { ok: true };
    } } }
  });
  await flush(); interval(); await flush();
  return { get video(){return activeVideo;}, hideVideo(){savedVideo=activeVideo;activeVideo=null;}, restoreVideo(){activeVideo=savedVideo;}, closePreview(){previewOpen=false;activeVideo=null;}, async tick(ms=1100){now+=ms;interval();await flush();}, selectPreview(label){previewLabel=label;selectedPreview=label;}, replaceVideo(){const replacement=new Element('video');Object.assign(replacement,{currentSrc:activeVideo.currentSrc,paused:activeVideo.paused,currentTime:activeVideo.currentTime,textTracks:[],pause(){this.paused=true;}});activeVideo=replacement;}, nodes, requests, downloads, fetched, documentEvents, timers, interval, get captionWrites() { return captionWrites; }, setState(value) { state = value; },
    observeResources(entries){resourceObserver({getEntries:()=>entries});},
    nextLesson(number) { pageLocation.pathname='/course/test/learn/lecture/'+number; activeVideo.currentSrc='lecture'+number+'.mp4'; },
    async pollJob() { const index=timers.findIndex(fn=>fn.delay===1500); if(index>=0) timers.splice(index,1)[0](); await flush(); },
    find: text => nodes.find(n => n.tag === 'button' && n.textContent === text), notice: nodes.find(n => n.id === 'translation-notice'),
    async poll() { timers.shift()?.(); await flush(); }
  };
}

test('next lecture starts without waiting for the previous background translation timer', async () => {
  const app=await page({autoTranslate:true});
  await app.tick(2000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
  app.nextLesson(2); await app.tick(); await app.tick(2000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,2);
  // Finish the old suspended loop: it must not release the newer lesson lock.
  await app.pollJob(); await app.tick(3000); await app.tick(3000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,2);
  app.setState('done'); await app.pollJob(); await app.tick();
  assert.equal(app.notice.dataset.state,'ready');
});

test('Udemy automatically obtains every caption from lecture metadata when the player has no loaded cues', async()=>{
 const app=await page({autoTranslate:true,trackCues:[]});await app.tick(2000);
 const start=app.requests.find(r=>r.type==='WEB_START');assert.ok(start);
 assert.equal(start.cues.length,2);assert.equal(start.cues.at(-1).end,5.75);
 assert.equal(app.requests.filter(r=>r.type==='FETCH_CAPTION').length,1);
});

test('a partial Udemy live track never substitutes for the full lecture SRT', async()=>{
 const full='1\n00:00:00,125 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:05,750\nSecond\n';
 const app=await page({autoTranslate:true,trackCues:[{startTime:0.125,endTime:2,text:'First'}],fullCaptionText:full});await app.tick(2000);
 const start=app.requests.find(r=>r.type==='WEB_START');assert.equal(start.cues.length,2);
 assert.equal(start.cues.at(-1).text,'Second');
 assert.equal(app.requests.filter(r=>r.type==='FETCH_CAPTION').length,1);
});

test('completed first lecture automatically translates the next lecture exactly once', async () => {
  const app=await page({autoTranslate:true}); await app.tick(2000);
  app.setState('done'); await app.pollJob();
  app.nextLesson(2); await app.tick(); await app.tick(2000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,2);
  await app.pollJob(); await app.tick(4000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,2);
  assert.equal(app.notice.dataset.state,'ready');
});

test('a slow old subtitle discovery cannot block the next lecture or overwrite its translation', async () => {
  const options={autoTranslate:true,coursera:true,deferFetch:true};
  const app=await page(options); await app.tick(2000);
  assert.equal(app.fetched.length,1); assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,0);
  app.nextLesson(2); await app.tick(); await app.tick(2000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
  app.setState('done'); await app.pollJob();
  options.releaseFetch(); await flush(); await app.tick(3000);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
  assert.equal(app.notice.dataset.state,'ready');
});

test('late preview captions restart automatic discovery after the initial retry window without duplicate jobs',async()=>{
  const app=await page({preview:true,autoTranslate:true});
  await app.tick(2000);await app.tick(5100);await app.tick(5100);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,0);
  app.observeResources([{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:150}]);
  await app.tick(1100);await app.tick(1100);await app.tick(1100);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
  await app.tick(6000);assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
});
test('preview always fetches its full caption file instead of using the player live text track',async()=>{
  const app=await page({preview:true,previewLiveTrack:true,resources:[{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:10}]});
  app.find('Translate').handlers.click();await flush();
  assert.equal(app.requests.filter(r=>r.type==='FETCH_CAPTION').length,1);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
});
test('preview never sends live-track fragments while its complete subtitle file is missing',async()=>{
  const app=await page({preview:true,previewLiveTrack:true,autoTranslate:true});
  await app.tick(2000);await app.tick(5100);await app.tick(5100);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,0);
  app.observeResources([{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:150}]);
  await app.tick(1100);await app.tick(1100);await app.tick(1100);
  const jobs=app.requests.filter(r=>r.type==='WEB_START');assert.equal(jobs.length,1);
  assert.deepEqual(jobs[0].cues.map(c=>[c.start,c.end]),[[0.125,2],[3,5.75]]);
  assert.equal(app.requests.filter(r=>r.type==='FETCH_CAPTION').length,1);
});
test('preview translates a full English HTML track before any VTT resource request occurs',async()=>{
  const app=await page({preview:true,autoTranslate:true,previewHtmlTracks:[{srclang:'en_US',src:'https://vtt-cf.udemycdn.com/2026-file/english.vtt'}]});
  await app.tick(2000);await app.tick();
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
  assert.equal(app.requests.filter(r=>r.type==='FETCH_CAPTION').length,1);
});
test('preview resolves caption metadata for the exact MP4 asset without caption resource history',async()=>{
  const app=await page({preview:true,autoTranslate:true,previewSource:'https://mp4-c.udemycdn.com/mp4/45413096/uuid/WebHD_720p.mp4?Expires=1',previewMetadata:{assets:[{id:999,captions:[{locale_id:'en_US',url:'https://vtt-cf.udemycdn.com/999/en_US/other.vtt'}]},{id:45413096,captions:[{locale_id:'en_US',url:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt'}]}]}});
  await app.tick(2000);await app.tick();
  const fetches=app.requests.filter(r=>r.type==='FETCH_CAPTION');assert.equal(fetches.length,1);assert.match(fetches[0].url,/123\/en_US/);
  assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
});
test('preview captions reserve space above player controls even at the lowest saved position',async()=>{
  const app=await page({preview:true,preferences:{verticalPosition:0},resources:[{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:10}]});
  app.find('Translate').handlers.click();await flush();app.setState('done');await app.poll();
  app.video.currentTime=3;app.interval();
  const overlay=app.nodes.find(n=>n.shadowRoot?.children.some(c=>c.className==='box'));
  assert.equal(overlay.style.top,'304px');assert.equal(overlay.style.display,'block');
});
test('joined sentences remain visible across inner cue boundaries and Burmese export uses exact outer times',async()=>{
  const app=await page({trackCues:[{startTime:0.125,endTime:2,text:'Hello,'},{startTime:2,endTime:5.75,text:'world.'}]});
  app.find('Translate').handlers.click();await flush();app.setState('done');await app.poll();
  app.video.currentTime=1;app.interval();assert.equal(app.nodes.find(n=>n.className==='burmese').textContent,'ပထမ ဒုတိယ');
  app.video.currentTime=3;app.interval();assert.equal(app.nodes.find(n=>n.className==='burmese').textContent,'ပထမ ဒုတိယ');
  app.find('မြန်မာ SRT').handlers.click();
  const exported=core.parseSubtitles(await app.downloads[0].text());
  assert.deepEqual(exported,[{start:0.125,end:5.75,text:'ပထမ ဒုတိယ'}]);
});
test('dragging the launcher saves its location without opening settings, restores it and clamps offscreen positions', async () => {
  const app = await page();
  const launcher = app.nodes.find(n => n.id === 'launcher');
  const panel = app.nodes.find(n => n.id === 'subtitle-settings');
  const host = app.nodes.find(n => n.style.cssText?.includes('z-index:2147483646'));
  launcher.handlers.pointerdown({button:0,pointerId:1,clientX:10,clientY:10});
  launcher.handlers.pointermove({pointerId:1,clientX:130,clientY:90,preventDefault(){}});
  launcher.handlers.pointerup({pointerId:1});
  launcher.handlers.click({detail:1,preventDefault(){}});
  assert.equal(panel.hidden,true);
  assert.equal(host.style.left,'120px'); assert.equal(host.style.top,'80px');
  const saved = app.requests.find(m=>m.type==='SET_WIDGET_POSITION').position;
  const restored = await page({widgetPosition:saved});
  const restoredHost = restored.nodes.find(n=>n.style.cssText?.includes('z-index:2147483646'));
  assert.equal(restoredHost.style.left,'120px'); assert.equal(restoredHost.style.top,'80px');
  const bounded = await page({widgetPosition:{x:9000,y:-100}});
  const boundedHost = bounded.nodes.find(n=>n.style.cssText?.includes('z-index:2147483646'));
  assert.equal(boundedHost.style.left,'552px'); assert.equal(boundedHost.style.top,'8px');
  launcher.handlers.click({detail:0}); assert.equal(panel.hidden,false);
});

test('dragging the caption updates both axes, saves only on release, and restores without changing video time', async () => {
  const app = await page();
  const box = app.nodes.find(n=>n.className==='box');
  const event = {button:0,pointerId:2,clientX:100,clientY:100,stopPropagation(){},preventDefault(){}};
  const time = app.video.currentTime;
  box.handlers.pointerdown(event);
  box.handlers.pointermove({...event,clientX:164,clientY:64});
  assert.equal(app.requests.filter(m=>m.type==='SET_PREFERENCES').length,0);
  box.handlers.pointerup(event); await flush();
  const saved = app.requests.find(m=>m.type==='SET_PREFERENCES').preferences;
  assert.equal(saved.horizontalPosition,60); assert.equal(saved.verticalPosition,30);
  assert.equal(app.video.currentTime,time);
  const restored = await page({preferences:saved});
  const position = restored.nodes.find(n=>n.attributes['aria-label']==='Subtitle vertical position');
  assert.equal(position.value,'30');
  const restoredBox = restored.nodes.find(n=>n.className==='box');
  restoredBox.handlers.pointerdown(event);
  restoredBox.handlers.pointermove({...event,clientX:10000,clientY:-10000});
  restoredBox.handlers.pointerup(event); await flush();
  const bounded = restored.requests.find(m=>m.type==='SET_PREFERENCES').preferences;
  assert.equal(bounded.horizontalPosition,100); assert.equal(bounded.verticalPosition,100);
});

test('a failed preview download retries once only after a fresh signed URL and never sends duplicate SRT jobs', async () => {
  const resource = (expiry,time) => ({name:`https://vtt-cf.udemycdn.com/123/en_US/original.vtt?Expires=${expiry}&Signature=test`,startTime:time});
  for (const failures of [1,2]) {
    const app = await page({preview:true,autoTranslate:true,captionFailures:failures,resources:[resource(100,10)]});
    await app.tick(2000); await app.tick();
    assert.equal(app.requests.filter(m=>m.type==='FETCH_CAPTION').length,1);
    app.observeResources([resource(500,20)]); await app.tick(); await app.tick();
    assert.equal(app.requests.filter(m=>m.type==='FETCH_CAPTION').length,2);
    assert.equal(app.requests.filter(m=>m.type==='WEB_START').length,failures===1?1:0);
    app.observeResources([resource(900,30)]); await app.tick(); await app.tick();
    assert.equal(app.requests.filter(m=>m.type==='FETCH_CAPTION').length,2);
  }
});

test('collapsed loading notice blocks Play until complete, then original timing controls captions and silent gaps', async () => {
  const app = await page(); app.find('Translate').handlers.click(); await flush();
  assert.equal(app.notice.hidden, false); assert.equal(app.notice.dataset.state, 'translating'); assert.equal(app.video.paused, true);
  assert.equal(app.nodes.find(n => n.id === 'subtitle-settings').hidden, true);
  app.video.paused = false; app.documentEvents.play({ target: app.video }); assert.equal(app.video.paused, true);
  app.setState('done'); await app.poll(); assert.equal(app.notice.dataset.state, 'ready');
  app.video.paused = false; app.documentEvents.play({ target: app.video }); assert.equal(app.video.paused, false);
  app.video.currentTime = 0.125; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ပထမ');
  app.video.currentTime = 2; app.interval(); assert.equal(app.nodes.find(n => n.shadowRoot?.children.some(c => c.className === 'box')).style.display, 'none');
  app.video.currentTime = 3; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ဒုတိယ');
});

test('failed or stopped full-file translation never leaves a green ready notice', async () => {
  for (const stop of [false, true]) {
    const app = await page(); app.find('Translate').handlers.click(); await flush();
    if (stop) app.find('Stop').handlers.click(); else { app.setState('error'); await app.poll(); }
    assert.equal(app.notice.hidden, false); assert.equal(app.notice.dataset.state, 'error');
    assert.match(app.notice.textContent, /စာတန်း မရသေးပါ/);
  }
});
test('paused lectures retain captions without rewriting identical DOM text on every tick', async () => {
  const app = await page(); app.find('Translate').handlers.click(); await flush();
  app.setState('done'); await app.poll(); app.video.currentTime = 1; app.interval();
  const writes = app.captionWrites;
  for (let i = 0; i < 20; i++) app.interval();
  assert.equal(app.captionWrites, writes); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ပထမ');
  app.documentEvents.scroll(); app.interval(); assert.equal(app.captionWrites, writes);
});
test('ready notice disappears after six seconds without clearing subtitles; pending warnings remain visible', async () => {
  const app = await page(); app.find('Translate').handlers.click(); await flush();
  app.setState('done'); await app.poll();
  const dismiss = app.timers.find(timer => timer.delay === 6000); assert.ok(dismiss);
  dismiss(); assert.equal(app.notice.hidden, true); assert.equal(app.nodes.find(n => n.id === 'launcher').textContent, '⚙ Subtitles');
  app.video.currentTime = 1; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ပထမ');
  app.setState('waiting'); app.find('Translate').handlers.click(); await flush();
  dismiss(); assert.equal(app.notice.hidden, false); assert.equal(app.notice.dataset.state, 'translating');
});

test('preview downloads its complete VTT, sends one whole SRT job and renders original millisecond boundaries after seeking', async () => {
  const app = await page({ preview: true, resources: [{ name: 'https://vtt-cf.udemycdn.com/123/en_US/original.vtt', startTime: 10 }] });
  app.find('Translate').handlers.click(); await flush();
  const download = app.requests.find(r => r.type === 'FETCH_CAPTION');
  assert.equal(download.url, 'https://vtt-cf.udemycdn.com/123/en_US/original.vtt');
  const jobs = app.requests.filter(r => r.type === 'WEB_START');
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].cues.map(c => [c.start, c.end, c.text]), [[0.125, 2, 'First'], [3, 5.75, 'Second']]);
  assert.equal(app.video.paused, true);
  app.setState('done'); await app.poll();
  const overlay = app.nodes.find(n => n.shadowRoot?.children.some(c => c.className === 'box'));
  app.video.currentTime = 3; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ဒုတိယ');
  app.video.currentTime = 0.124; app.interval(); assert.equal(overlay.style.display, 'none');
  app.video.currentTime = 0.125; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ပထမ');
  app.video.currentTime = 2; app.interval(); assert.equal(overlay.style.display, 'none');
});

test('Coursera fetches a complete English subtitle file once, translates in one job and exports both SRTs at original times', async () => {
  const app = await page({ coursera: true });
  app.find('မြန်မာ SRT').handlers.click(); assert.equal(app.downloads.length, 0);
  app.find('Translate').handlers.click(); await flush();
  assert.equal(app.fetched.length, 1); assert.equal(app.fetched[0].init.credentials, 'same-origin');
  const jobs = app.requests.filter(r => r.type === 'WEB_START'); assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].cues.map(c => [c.start, c.end]), [[0.125, 2], [3, 5.75]]);
  assert.equal(app.video.paused, true);
  app.setState('done'); await app.poll();
  await app.find('English SRT').handlers.click(); app.find('မြန်မာ SRT').handlers.click();
  assert.equal(app.fetched.length, 1); assert.equal(app.downloads.length, 2);
  const english = core.parseSubtitles(await app.downloads[0].text()), burmese = core.parseSubtitles(await app.downloads[1].text());
  assert.deepEqual(english.map(c => c.text), ['First', 'Second']); assert.deepEqual(burmese.map(c => c.text), ['ပထမ', 'ဒုတိယ']);
  assert.deepEqual(english.map(c => [c.start,c.end]), burmese.map(c => [c.start,c.end]));
  app.video.currentTime = 3; app.interval(); assert.equal(app.nodes.find(n => n.className === 'burmese').textContent, 'ဒုတိယ');
});

test('Coursera login or access failures never send a partial subtitle job', async () => {
  const app = await page({ coursera: true, denied: true });
  app.find('Translate').handlers.click(); await flush();
  assert.equal(app.requests.some(r => r.type === 'WEB_START'), false); assert.equal(app.notice.dataset.state, 'error');
});


test('automatic preview translation survives blob churn and video replacement without cancelling or resending', async () => {
 const app=await page({preview:true,autoTranslate:true,resources:[{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:10}]});
 await app.tick(2000); assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
 for(let i=0;i<5;i++){app.video.currentSrc='blob:transport-'+i;await app.tick();}
 app.hideVideo();await app.tick();app.restoreVideo();await app.tick();
 app.replaceVideo();await app.tick();
 assert.equal(app.requests.filter(r=>r.type==='WEB_CANCEL').length,0);assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);
 app.setState('done');await app.poll();app.video.currentTime=3;await app.tick();
 assert.equal(app.nodes.find(n=>n.className==='burmese').textContent,'ဒုတိယ');
 app.video.currentSrc='blob:after-completion';await app.tick();
 assert.equal(app.requests.filter(r=>r.type==='WEB_START').length,1);assert.equal(app.notice.dataset.state,'ready');
});

test('a genuinely different preview still invalidates and cancels its previous subtitles', async () => {
 const app=await page({preview:true,resources:[{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:10}]});
 app.find('Translate').handlers.click();await flush();app.selectPreview('Different preview.mp4');app.video.currentSrc='blob:other';await app.tick();
 assert.equal(app.requests.filter(r=>r.type==='WEB_CANCEL').length,1);
 assert.notEqual(app.notice.dataset.state,'ready');
});


test('closing the preview still cancels a pending job after temporary video gaps are tolerated', async () => {
 const app=await page({preview:true,resources:[{name:'https://vtt-cf.udemycdn.com/123/en_US/original.vtt',startTime:10}]});
 app.find('Translate').handlers.click();await flush();app.closePreview();await app.tick();
 assert.equal(app.requests.filter(r=>r.type==='WEB_CANCEL').length,1);
});
