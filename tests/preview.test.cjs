const { test } = require('node:test');
const assert = require('node:assert/strict');
const preview = require('../preview-core.js');
const resource = (asset = 123, startTime = 10) => ({ name: `https://vtt-cf.udemycdn.com/${asset}/en_US/original.vtt?Signature=abc`, startTime });
test('preview English setup opens More then Captions, selects English and closes only its own menu',()=>{
  let phase='closed',checked=false;const clicks=[];
  const node=(name,click)=>({textContent:name,getAttribute:k=>k==='aria-label'?name:k==='aria-checked'?String(checked):null,click});
  const more=node('More',()=>{clicks.push('More');phase=phase==='closed'?'more':'closed';});
  const captions=node('Captions',()=>{clicks.push('Captions');phase='languages';});
  const english=node('English (US) [Auto]',()=>{clicks.push('English');checked=true;});
  const doc={querySelectorAll:s=>s==='[role="menuitem"]'&&phase==='more'?[captions]:s==='[role="menuitemradio"]'&&phase==='languages'?[english]:[]};
  const setup=preview.createEnglishCaptionSetup(),step=now=>setup.step({player:{querySelectorAll:()=>[more]},document:doc,key:'promo',now});
  assert.equal(step(0),true);assert.equal(step(100),true);assert.deepEqual(clicks,['More']);
  assert.equal(step(500),true);assert.equal(step(1000),false);assert.equal(checked,true);
  assert.deepEqual(clicks,['More','Captions','English','More']);step(2000);assert.equal(clicks.length,4);
});
test('preview English setup supports direct Captions buttons and resets for a new preview identity',()=>{
  let open=false,selected=0,opened=0;
  const button={getAttribute:()=> 'Captions',click(){open=!open;opened++;}};
  const english={textContent:'English',getAttribute:k=>k==='aria-label'?null:'false',click(){selected++;}};
  const setup=preview.createEnglishCaptionSetup(),player={querySelectorAll:()=>[button]},doc={querySelectorAll:s=>s==='[role="menuitemradio"]'&&open?[english]:[]};
  setup.step({player,document:doc,key:'one',now:0});setup.step({player,document:doc,key:'one',now:500});
  assert.equal(selected,1);assert.equal(open,false);
  setup.step({player,document:doc,key:'two',now:1000});setup.step({player,document:doc,key:'two',now:1500});
  assert.equal(selected,2);assert.equal(opened,4);
});
test('preview English setup never selects another language and stops if the menu cannot load',()=>{
  let clicked=0;const setup=preview.createEnglishCaptionSetup();
  const german={textContent:'German',getAttribute:()=>null,click(){throw new Error('Wrong language');}};
  assert.equal(setup.step({player:{},document:{querySelectorAll:()=>[german]},key:'de',now:0}),false);
  const player={querySelectorAll:()=>[{getAttribute:()=> 'More',click(){clicked++;}}]},document={querySelectorAll:()=>[]};
  for(let i=0;i<20;i++)setup.step({player,document,key:'empty',now:i*500});
  assert.equal(clicked,1);
});
test('explicit English caption tracks allow signed CDN files but reject other hosts and languages',()=>{
  const url='https://vtt-cf.udemycdn.com/2026-random/subtitle.vtt?Expires=1&Signature=test';
  assert.equal(preview.englishCaptionUrl({srclang:'en_US',src:url}),url);
  assert.equal(preview.englishCaptionUrl({locale_id:'en',url}),url);
  for(const c of [{srclang:'de',src:url},{srclang:'en',src:'https://evil.test/en.vtt'},{srclang:'en',src:'https://vtt-cf.udemycdn.com.evil.test/en.vtt'},{srclang:'en',src:'https://vtt-cf.udemycdn.com/video.mp4'}])assert.equal(preview.englishCaptionUrl(c),'');
});
test('metadata captions must belong to the exact selected MP4 asset and retain original signatures',()=>{
  const media='https://mp4-c.udemycdn.com/mp4/45413096/uuid/WebHD_720p.mp4?Expires=1796576736&Signature=test';
  const first='https://vtt-cf.udemycdn.com/123/en_US/original.vtt?Expires=10&Signature=original';
  const data={items:[{id:99,captions:[{locale_id:'en_US',url:'https://vtt-cf.udemycdn.com/99/en_US/other.vtt'}]},{asset:{id:45413096,captions:[{locale_id:'de_DE',url:first},{locale_id:'en_US',url:first}]}}]};
  assert.equal(preview.mediaAssetId(media),'45413096');assert.equal(preview.metadataCaption(JSON.stringify(data),media),first);
  assert.equal(preview.metadataCaption(data,media.replace('45413096','8888')),'');
  assert.equal(preview.metadataCaption(data,'https://evil.test/mp4/45413096/x.mp4'),'');
  assert.equal(preview.metadataCaption('{invalid',media),'');
});

test('preview accepts only real English CDN VTT resources and excludes thumbnails and unrelated hosts', () => {
  assert.equal(preview.captionResource(resource()).asset, '123');
  for (const name of ['https://example.com/123/en_US/original.vtt', 'https://vtt-cf.udemycdn.com.evil.test/123/en_US/original.vtt', 'http://vtt-cf.udemycdn.com/123/en_US/original.vtt', 'https://vtt-cf.udemycdn.com/123/de_DE/original.vtt', 'https://mp4-c.udemycdn.com/123/thumb-sprites.vtt', 'https://vtt-cf.udemycdn.com:8443/123/en_US/original.vtt']) {
    assert.equal(preview.captionResource({ name, startTime: 0 }), null);
  }
});

test('preview selection cannot reuse old captions while the same video element changes source', () => {
  const tracker = preview.create();
  tracker.observe([resource()]);
  assert.equal(tracker.forSource('blob:first'), resource().name);
  assert.equal(tracker.forSource('blob:first'), resource().name);
  assert.equal(tracker.forSource('blob:missing-captions'), '');
  tracker.begin(100, 'blob:missing-captions');
  tracker.observe([resource(123, 50), resource(456, 110)]);
  assert.equal(tracker.forSource('blob:missing-captions'), '');
  assert.equal(tracker.forSource('blob:second'), resource(456, 110).name);
  assert.equal(tracker.forSource('blob:third'), '');
});

test('ambiguous preview resource history fails closed rather than translating another asset', () => {
  const tracker = preview.create();
  tracker.observe([resource(1), resource(2, 20)]);
  assert.equal(tracker.forSource('blob:unknown'), '');
  tracker.begin(30, 'blob:unknown');
  tracker.observe([resource(3, 40), resource(3, 50)]);
  assert.equal(tracker.forSource('blob:known'), resource(3, 50).name);
});

test('a refreshed signed URL replaces the selected expired URL only for the exact same subtitle file', () => {
  const tracker = preview.create();
  const signed = (expires,startTime,path='123/en_US/original.vtt') => ({name:`https://vtt-cf.udemycdn.com/${path}?Expires=${expires}&Signature=test`,startTime});
  const old = signed(100,1), fresh = signed(500,2);
  tracker.observe([old]); assert.equal(tracker.forSource('blob:same'),old.name);
  tracker.observe([fresh,signed(900,3,'456/en_US/original.vtt')]);
  assert.equal(tracker.forSource('blob:same'),fresh.name);
  tracker.observe([signed(50,4),signed(1000,5,'123/en_US/different.vtt')]);
  assert.equal(tracker.forSource('blob:same'),fresh.name);
  tracker.begin(10,'blob:same'); tracker.observe([signed(1500,11,'456/en_US/original.vtt')]);
  assert.equal(tracker.forSource('blob:same'),'');
  assert.match(tracker.forSource('blob:next'),/456\/en_US/);
});
