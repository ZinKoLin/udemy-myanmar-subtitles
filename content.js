(() => {
  let video = null, sourceUrl = location.pathname, cues = [], translations = new Map(), generation = 0, running = false;
  let imported = false, visible = true, lastScan = 0, ownedTrack = null, lastCaptionIndex = -1, discovering = null;
  let browserJobId = null, waitingForFullSrt = false, renderDirty = true, lastRendered = '', lastMediaCheck = 0, lastVideoBounds = '';
  let preferences = SubtitleCore.preferences(), settingsReady = false, autoBusy = false, autoStarted = false, autoAttempts = 0, nextAutoAt = Date.now() + 1800, mediaSource = '';
  let lessonEpoch = 0;
  const isCoursera = ['coursera.org', 'www.coursera.org'].includes(location.hostname);
  let courseraFile = null, udemyFile = null;
  let failedPreviewCaption = '', previewCaptionRefreshes = 0, latePreviewWake = '', completePreviewFile = null;
  const previewSource = PreviewSubtitleSource.create();
  const previewEnglishSetup = PreviewSubtitleSource.createEnglishCaptionSetup();
  let previewMetadataScan = { at: 0, asset: '', url: '' };
  // Read only subtitle resource URLs the player already requested. No traffic
  // interception, media download, new host permission, or page-world bridge.
  previewSource.observe(performance.getEntriesByType('resource'));
  const previewObserver = new PerformanceObserver(list => previewSource.observe(list.getEntries()));
  previewObserver.observe({ type: 'resource', buffered: true });
  function previewPlayer() { return video?.closest('[role="dialog"]')?.querySelector('[data-purpose="media-player-container"]') || null; }
  let previewSelection = 0;
  function mediaIdentity(candidate) {
    const dialog = candidate?.closest('[role="dialog"]') || (!candidate ? document.querySelector('[role="dialog"] [data-purpose="media-player-container"]')?.closest('[role="dialog"]') : null);
    const player = dialog?.querySelector('[data-purpose="media-player-container"]');
    if (!player) return candidate?.currentSrc || '';
    const row = dialog.querySelector('button[class*="__current-preview-row"],button[aria-current="true"],button[aria-pressed="true"]');
    const label = player.getAttribute?.('aria-label') || '';
    const selected = row?.textContent?.replace(/\s+/g, ' ').trim() || '';
    // A blob URL identifies a player transport, not a lesson. Udemy can replace
    // that URL or the video element while this exact preview remains selected.
    return label || selected ? 'preview:' + JSON.stringify([label, selected, previewSelection]) : candidate?.currentSrc || '';
  }
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:18px;top:80px;z-index:2147483646;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `:host{all:initial}[hidden]{display:none!important}section{width:min(290px,calc(100vw - 72px));max-height:calc(100vh - 160px);overflow-y:auto;padding:16px;border:1px solid #52617a;border-radius:12px;background:#101a2bf5;color:#edf3ff;font:13px/1.8 "Myanmar Text",sans-serif;box-shadow:0 10px 35px #0005}h2{font-size:16px;margin:0 0 8px}button,label{font:inherit}button{padding:7px 10px;border:0;border-radius:6px;background:#a5f3d1;color:#102b25;cursor:pointer;margin:4px 4px 4px 0}button.secondary{background:#293b55;color:white}button:disabled{opacity:.5;cursor:default}input[type=file]{display:none}p{margin:8px 0;color:#c5d3e7}small{display:block;color:#b9c9dd}#hide{float:right;background:transparent;color:white}#launcher{display:block;margin:0 0 8px auto;padding:8px 12px;border:1px solid #52617a;border-radius:22px;background:#101a2be8;color:#edf3ff;font:13px/1.6 "Myanmar Text",sans-serif;box-shadow:0 3px 12px #0004}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #fff;outline-offset:2px}`;
  shadow.append(style);
  style.textContent += '#launcher,section,#translation-notice{pointer-events:auto}#launcher{cursor:grab;touch-action:none;user-select:none}#launcher:active{cursor:grabbing}';
  function element(tag, text, parent) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent?.append(node);
    return node;
  }
  const launcher = element('button', '⚙ Subtitles', shadow); launcher.id = 'launcher';
  launcher.title = 'နေရာရွှေ့ရန် mouse ဖြင့် ဆွဲပါ။ Settings ဖွင့်ရန် နှိပ်ပါ။';
  let widgetPosition = null, widgetTouched = false, widgetDrag = null, ignoreWidgetClickUntil = 0;
  function placeWidget(position = widgetPosition) {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
    const rect = host.getBoundingClientRect();
    widgetPosition = {
      x: Math.max(8, Math.min(position.x, Math.max(8, innerWidth - rect.width - 8))),
      y: Math.max(8, Math.min(position.y, Math.max(8, innerHeight - rect.height - 8)))
    };
    host.style.right = 'auto'; host.style.left = `${widgetPosition.x}px`; host.style.top = `${widgetPosition.y}px`;
  }
  launcher.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false) return;
    const rect = host.getBoundingClientRect();
    widgetDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
    launcher.setPointerCapture?.(event.pointerId);
  });
  launcher.addEventListener('pointermove', event => {
    if (!widgetDrag || event.pointerId !== widgetDrag.id) return;
    const dx = event.clientX - widgetDrag.x, dy = event.clientY - widgetDrag.y;
    if (!widgetDrag.moved && Math.hypot(dx, dy) < 5) return;
    widgetDrag.moved = true; widgetTouched = true; event.preventDefault();
    placeWidget({ x: widgetDrag.left + dx, y: widgetDrag.top + dy });
  });
  function endWidgetDrag(event) {
    if (!widgetDrag || event.pointerId !== widgetDrag.id) return;
    const moved = widgetDrag.moved; widgetDrag = null;
    if (launcher.hasPointerCapture?.(event.pointerId)) launcher.releasePointerCapture(event.pointerId);
    if (moved) {
      ignoreWidgetClickUntil = Date.now() + 500;
      chrome.runtime.sendMessage({ type: 'SET_WIDGET_POSITION', position: widgetPosition }).catch(() => {});
    }
  }
  launcher.addEventListener('pointerup', endWidgetDrag);
  launcher.addEventListener('pointercancel', endWidgetDrag);
  window.addEventListener('resize', () => placeWidget());
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => placeWidget()).observe(host);
  queueMicrotask(async () => {
    try {
      const saved = await chrome.runtime.sendMessage({ type: 'GET_WIDGET_POSITION' });
      if (saved?.ok && !widgetTouched) placeWidget(saved.position);
    } catch { /* Keep the default location when the extension is reloading. */ }
  });
  launcher.setAttribute('aria-controls', 'subtitle-settings');
  let readyNoticeTimer = null;
  const readyNotice = element('button', '', shadow); readyNotice.hidden = true; readyNotice.id = 'translation-notice';
  readyNotice.setAttribute('role', 'status'); readyNotice.setAttribute('aria-live', 'polite');
  readyNotice.style.cssText = 'display:block;margin:0 0 8px auto;max-width:290px;background:#a5f3d1;color:#102b25;font:13px/1.7 "Myanmar Text",sans-serif;padding:8px 12px;border:0;border-radius:8px;cursor:pointer';
  readyNotice.addEventListener('click', () => setPanelOpen(true));
  function resetReadyTimer() { if (readyNoticeTimer !== null) clearTimeout(readyNoticeTimer); readyNoticeTimer = null; }
  function clearReady() { resetReadyTimer(); launcher.textContent = '⚙ Subtitles'; readyNotice.hidden = true; delete readyNotice.dataset.state; }
  function announcePending() {
    resetReadyTimer();
    launcher.textContent = '⏳ ဘာသာပြန်နေပါသည်';
    readyNotice.dataset.state = 'translating'; readyNotice.style.background = '#ffe08a';
    readyNotice.textContent = '⏳ ဘာသာပြန်နေပါသည်။ စာတန်းမရသေးပါ။\nအသင့်ဖြစ်မှ Play နှိပ်ကြည့်ပါ။';
    readyNotice.hidden = false;
  }
  function announceError() {
    resetReadyTimer();
    launcher.textContent = '⚠ စာတန်း မရသေးပါ';
    readyNotice.dataset.state = 'error'; readyNotice.style.background = '#ffc3b8';
    readyNotice.textContent = '⚠ ဘာသာပြန်မပြီးသေးပါ။ စာတန်း မရသေးပါ။\nအသေးစိတ်ကြည့်ရန် နှိပ်ပါ။'; readyNotice.hidden = false;
  }
  function announceReady(count, cached = false) {
    resetReadyTimer();
    launcher.textContent = '✓ Subtitles ready';
    readyNotice.dataset.state = 'ready'; readyNotice.style.background = '#a5f3d1';
    readyNotice.textContent = `✓ စာတန်းထိုး အသင့်ဖြစ်ပြီ — ${count} / ${count}${cached ? ' (သိမ်းထားပြီးသား)' : ''}`;
    readyNotice.hidden = false;
    const displayedGeneration = generation;
    readyNoticeTimer = setTimeout(() => {
      if (generation !== displayedGeneration || readyNotice.dataset.state !== 'ready') return;
      readyNotice.hidden = true; launcher.textContent = '⚙ Subtitles'; readyNoticeTimer = null;
    }, 6000);
  }
  const panel = element('section', '', shadow); panel.id = 'subtitle-settings';
  panel.setAttribute('aria-label', 'Subtitle settings');
  const hide = element('button', 'Collapse', panel); hide.id = 'hide';
  element('h2', 'Subtitle settings', panel);
  function setPanelOpen(open, focus = false) {
    panel.hidden = !open;
    placeWidget();
    launcher.setAttribute('aria-expanded', String(open));
    launcher.setAttribute('aria-label', open ? 'Collapse subtitle settings' : 'Open subtitle settings');
    if (focus) (open ? hide : launcher).focus();
  }
  setPanelOpen(false);
  launcher.addEventListener('click', event => {
    if (Date.now() < ignoreWidgetClickUntil && event?.detail !== 0) { event?.preventDefault(); return; }
    setPanelOpen(panel.hidden);
  });
  shadow.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.stopPropagation(); setPanelOpen(false, true); }
  });
  element('small', 'Automatically prepare Burmese subtitles when the lecture changes.', panel);
  const status = element('p', 'Waiting for the lecture video.', panel);
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const methodLabel = element('label', 'Translation method ', panel); methodLabel.style.display = 'block';
  const method = element('select', '', methodLabel); method.setAttribute('aria-label', 'Translation method'); method.disabled = true;
  for (const [value, title] of [['browser', 'Gemini browser — full SRT'], ['api', 'Gemini API — original method'], ['n8n', 'n8n server — full SRT']]) {
    const option = element('option', title, method); option.value = value;
  }
  const methodHelp = element('small', '', panel);
  const browserModelLabel = element('label', 'Gemini browser model ', panel); browserModelLabel.style.display = 'block';
  const browserModel = element('select', '', browserModelLabel); browserModel.setAttribute('aria-label', 'Gemini browser model'); browserModel.disabled = true;
  for (const [value, title] of [['hydrogen-medium', 'Hydrogen Medium (မူလ)'], ['argon-medium', 'Argon Medium'], ['flash-lite', 'Flash-Lite'], ['current', 'Gemini မှာ ကိုယ်တိုင်ရွေးထားသည့် model']]) {
    const option = element('option', title, browserModel); option.value = value;
  }
  element('small', 'Model limit ဖြစ်လျှင် ပြောင်းရွေးပြီး Translate ပြန်နှိပ်ပါ။ ကိုယ်တိုင်ရွေးသည့်နည်းမှာ Gemini chat ထဲတွင် model ကို အရင်ရွေးပါ။', browserModelLabel);
  browserModel.addEventListener('change', async () => {
    browserModel.disabled = true;
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'SET_BROWSER_MODEL', model: browserModel.value });
      if (!reply?.ok) throw new Error(reply?.error || 'Model ကို မသိမ်းနိုင်ပါ။');
      browserModelChanged();
      status.textContent = 'Model ပြောင်းပြီးပါပြီ။ Translate ပြန်နှိပ်ပါ။';
    } catch (error) { status.textContent = error.message; }
    finally { await refreshMethod().catch(() => {}); }
  });
  function showMethod(provider) {
    method.value = ['api', 'n8n'].includes(provider) ? provider : 'browser';
    browserModelLabel.hidden = method.value === 'api';
    methodHelp.textContent = method.value === 'api' ? 'Original API translation: 24 lines per request. Configure keys and models in the extension popup.' : method.value === 'n8n' ? 'Full SRT through n8n. Gemini runs on your server; no Gemini tab opens here. Configure n8n in the extension popup.' : 'သင့် Pro အကောင့်နှင့် ရွေးထားသည့် model ဖြင့် SRT တစ်ဖိုင်လုံး ပို့ပါသည်။';
  }
  async function refreshMethod() {
    const reply = await chrome.runtime.sendMessage({ type: 'GET_PROVIDER' });
    if (!reply?.ok) throw new Error('Could not load the translation method. Reload this lecture.');
    showMethod(reply.provider); method.disabled = false;
    browserModel.value = reply.browserModel || 'hydrogen-medium'; browserModel.disabled = false;
  }
  method.addEventListener('change', async () => {
    const provider = method.value;
    autoStarted = true; cancel(); translations.clear(); clearReady(); overlay.style.display = 'none'; method.disabled = true;
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'SET_PROVIDER', provider });
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the translation method.');
      showMethod(reply.provider);
      status.textContent = reply.provider === 'api' ? 'Original Gemini API method selected. Click Translate. API keys and model settings are preserved.' : reply.provider === 'n8n' ? 'n8n server method selected. Click Translate after server setup.' : 'Gemini browser method selected. Click Translate.';
    } catch (error) { status.textContent = error.message; await refreshMethod().catch(() => {}); }
    finally { method.disabled = false; }
  });
  // Load after the UI has been created so event handlers can safely access its controls.
  queueMicrotask(() => refreshMethod().catch(error => { status.textContent = error.message; }));
  const scan = element('button', 'Find subtitles', panel); scan.className = 'secondary';
  const start = element('button', 'Translate', panel);
  const stop = element('button', 'Stop', panel); stop.className = 'secondary'; stop.disabled = true;
  const exportEnglish = element('button', 'English SRT', panel); exportEnglish.className = 'secondary';
  const exportBurmese = element('button', 'မြန်မာ SRT', panel); exportBurmese.className = 'secondary';
  function downloadSrt(snapshot, language) {
    const blob = new Blob([BrowserSubtitleCore.toSrt(snapshot)], { type: 'application/x-subrip;charset=utf-8' });
    const url = URL.createObjectURL(blob), anchor = document.createElement('a');
    const title = location.pathname.split('/').filter(Boolean).pop() || 'subtitles';
    anchor.href = url; anchor.download = `${title.replace(/[^a-z0-9_-]/gi, '_').slice(0, 80)}-${language}.srt`;
    document.documentElement.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  exportEnglish.addEventListener('click', async () => {
    const token = generation;
    try {
      const snapshot = await timedSubtitles();
      if (token !== generation) return;
      downloadSrt(snapshot, 'en');
    } catch (error) { if (token === generation) status.textContent = error.message; }
  });
  exportBurmese.addEventListener('click', () => {
    try {
      if (!cues.length || translations.size !== cues.length || cues.some((_, i) => !translations.get(i))) throw new Error('မြန်မာစာတန်း အပြည့်အစုံ အသင့်ဖြစ်မှ SRT ဒေါင်းလုဒ်လုပ်နိုင်ပါမည်။');
      const joined = NaraNarration.groupCues(cues, translations);
      downloadSrt(joined.cues.map((cue, i) => ({ ...cue, text: joined.texts.get(i) })), 'my');
    } catch (error) { status.textContent = error.message; }
  });
  const label = element('label', '', panel);
  const toggle = element('input', '', label); toggle.type = 'checkbox'; toggle.checked = true;
  const narrationLabel = element('label', '', panel); narrationLabel.style.display = 'block';
  const narrationToggle = element('input', '', narrationLabel); narrationToggle.type = 'checkbox';
  narrationToggle.setAttribute('aria-label', 'Read Burmese aloud with Nara');
  narrationLabel.append(document.createTextNode(' မြန်မာစာတန်းကို Nara အသံဖြင့် ဖတ်ပြရန်'));
  const narrationVoiceLabel = element('label', 'Nara အသံ ', panel);
  narrationVoiceLabel.style.display = 'block';
  const narrationVoice = element('select', '', narrationVoiceLabel); narrationVoice.setAttribute('aria-label', 'Nara voice');
  for (const name of ['thazin', 'shoon', 'ko-banyar', 'htet-myat']) { const option = element('option', name, narrationVoice); option.value = name; }
  const rateLabel = element('label', 'ဖတ်ပြအမြန်နှုန်း ', panel);
  rateLabel.style.display = 'block';
  const narrationRate = element('select', '', rateLabel); narrationRate.setAttribute('aria-label', 'Nara reading speed');
  for (const rate of [0.9, 1, 1.1]) { const option = element('option', `${rate}×`, narrationRate); option.value = String(rate); }
  const highlightLabel = element('label', '', panel); highlightLabel.style.display = 'block';
  const narrationHighlight = element('input', '', highlightLabel); narrationHighlight.type = 'checkbox';
  narrationHighlight.setAttribute('aria-label', 'Highlight spoken caption');
  highlightLabel.append(document.createTextNode(' ဖတ်နေသောစာတန်းကို အရောင်ပြရန်'));
  element('small', 'အရောင်ပြမှုသည် အသံကြာချိန်နှင့် စာအရှည်အပေါ် ခန့်မှန်းထားခြင်းဖြစ်ပါသည်။', panel);
  const dictionaryDetails = element('details', '', panel);
  element('summary', 'အသံထွက် ပြင်ရန် စကားလုံးစာရင်း', dictionaryDetails);
  const narrationDictionary = element('textarea', '', dictionaryDetails);
  narrationDictionary.setAttribute('aria-label', 'Nara pronunciation dictionary'); narrationDictionary.maxLength = 2000;
  narrationDictionary.rows = 4; narrationDictionary.style.cssText = 'width:100%;box-sizing:border-box;font:inherit;';
  element('small', 'တစ်ကြောင်းလျှင် Python=ပိုင်သွန် ပုံစံရေးပါ။ အသံကိုသာ ပြောင်းဖတ်ပြီး SRT စာသားမပြောင်းပါ။ သိမ်းရန် စာရေးကွက်အပြင်ကို နှိပ်ပါ။ အများဆုံး စကားလုံး ၃၀ ဖြစ်ပါသည်။', dictionaryDetails);
  element('small', 'IT၊ Egs၊ EBS၊ EC2၊ AWS၊ API စသည့် အတိုကောက်များကို စာလုံးတစ်လုံးချင်း အလိုအလျောက် ဖတ်ပါသည်။ စကားလုံးစာရင်းတွင် ကိုယ်တိုင်ပြင်ထားလျှင် ထိုအသံထွက်ကို ဦးစားပေးပါသည်။', dictionaryDetails);
  const muteLabel = element('label', '', panel); muteLabel.style.display = 'block';
  const narrationMute = element('input', '', muteLabel); narrationMute.type = 'checkbox';
  narrationMute.setAttribute('aria-label', 'Mute original audio during Nara narration');
  muteLabel.append(document.createTextNode(' ဖတ်ပြနေစဉ် မူရင်းအသံပိတ်ရန်'));
  element('small', 'စာတန်းတိုများကို မူရင်းဝါကျအလိုက် ဆက်ပြပြီး Nara က တစ်ဆက်တည်းဖတ်ပါသည်။ စာရှည်လျှင် နှစ်ကြောင်းစီ ဆက်ပြပါသည်။ ဖတ်မပြီးသေးလျှင် ဗီဒီယိုခဏရပ်ပြီး အလိုအလျောက် ဆက်ပါသည်။', panel);
  const narrationStatus = element('p', '', panel); narrationStatus.setAttribute('role', 'status');
  const narrationMetrics = element('small', '', panel); narrationMetrics.setAttribute('aria-label', 'Nara waiting statistics');
  const narrator = NaraNarration.create({
    request: (text, voice) => chrome.runtime.sendMessage({ type: 'NARA_SPEAK', text, voice }),
    makeAudio(encoded) {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      const audio = new Audio(url); audio.preload = 'auto'; audio.naraUrl = url; return audio;
    },
    disposeAudio(audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(audio.naraUrl); },
    status(text) { if (narrationStatus.textContent !== text) narrationStatus.textContent = text; }
  });
  for (const control of [narrationToggle, narrationVoice, narrationMute, narrationRate, narrationHighlight, narrationDictionary]) control.addEventListener('change', savePreferences);
  document.addEventListener('pause', event => narrator.pause(event.target), true);
  document.addEventListener('seeking', event => narrator.seek(event.target), true);
  document.addEventListener('ratechange', event => narrator.rateChange(event.target), true);
  window.addEventListener('pagehide', () => narrator.dispose());
  window.addEventListener('pageshow', () => narrator.configure(preferences));
  label.append(document.createTextNode(' Show Burmese subtitles'));
  const autoLabel = element('label', '', panel);
  autoLabel.style.display = 'block';
  const autoToggle = element('input', '', autoLabel); autoToggle.type = 'checkbox'; autoToggle.checked = true;
  autoLabel.append(document.createTextNode(' Translate automatically'));
  const sizeLabel = element('label', 'Font size ', panel); sizeLabel.style.display = 'block';
  const size = element('select', '', sizeLabel); size.setAttribute('aria-label', 'Font size');
  for (const value of [16, 20, 23, 26, 30, 36, 42, 48]) { const option = element('option', `${value} px`, size); option.value = value; }
  const colorLabel = element('label', ' Text color ', panel);
  const color = element('input', '', colorLabel); color.type = 'color'; color.setAttribute('aria-label', 'Text color');
  const positionLabel = element('label', 'Subtitle position ', panel); positionLabel.style.display = 'block';
  const positionValue = element('output', '', positionLabel);
  const position = element('input', '', positionLabel);
  position.type = 'range'; position.min = '0'; position.max = '100'; position.step = '1'; position.value = '20';
  position.setAttribute('aria-label', 'Subtitle vertical position'); position.style.cssText = 'display:block;width:100%;accent-color:#a5f3d1';
  element('small', 'Left: lower / Right: higher', panel);
  element('small', 'If subtitles are unavailable, import an English .vtt or .srt file.', panel);
  const file = element('input', '', panel); file.type = 'file'; file.accept = '.vtt,.srt'; file.setAttribute('aria-label', 'English subtitle file');
  const chooseFile = element('button', 'Choose subtitle file', panel); chooseFile.className = 'secondary';
  const fileName = element('small', 'No file selected.', panel);
  chooseFile.addEventListener('click', () => file.click());
  element('small', 'Gemini browser sends one complete SRT file using your signed-in account. Keep its tab open until finished. API mode is optional in extension settings.', panel);
  document.documentElement.append(host);
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;z-index:2147483645;pointer-events:none;text-align:center;display:none;box-sizing:border-box;padding:0 12px;';
  const captionShadow = overlay.attachShadow({ mode: 'open' });
  const captionStyle = document.createElement('style');
  captionStyle.textContent = ':host{all:initial}.box{display:inline-block;max-width:100%;border-radius:6px;background:#070d16e8;padding:6px 14px;color:white;text-shadow:0 1px 2px black;font:clamp(15px,2vw,23px)/1.7 "Myanmar Text",sans-serif;white-space:pre-line;overflow-wrap:anywhere}.english{font-size:.78em;color:#d8e2ef}.burmese{color:#fff}';
  captionShadow.append(captionStyle);
  const box = element('div', '', captionShadow); box.className = 'box';
  box.style.cssText = 'pointer-events:auto;cursor:grab;touch-action:none;user-select:none;box-sizing:border-box;';
  box.title = 'စာတန်းနေရာရွှေ့ရန် mouse ဖြင့် ဖိဆွဲပါ။';
  const burmese = element('div', '', box); burmese.className = 'burmese';
  let captionDrag = null;
  function positionCaption() {
    if (!video) return;
    const rect = video.getBoundingClientRect();
    const controlInset = previewPlayer() ? Math.min(56, rect.height / 4) : 8;
    const bottom = Math.max(rect.top + Math.min(overlay.offsetHeight + 8, rect.height - controlInset), Math.min(rect.bottom - controlInset, rect.bottom - rect.height * preferences.verticalPosition / 100));
    overlay.style.top = `${bottom}px`; overlay.style.transform = 'translateY(-100%)';
    const maxShift = Math.max(0, (rect.width - box.getBoundingClientRect().width) / 2 - 12);
    const shift = Math.max(-maxShift, Math.min(maxShift, rect.width * (preferences.horizontalPosition - 50) / 100));
    box.style.transform = `translateX(${shift}px)`;
  }
  box.addEventListener('pointerdown', event => {
    if (!video || event.button !== 0 || event.isPrimary === false) return;
    const rect = video.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    captionDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, vertical: preferences.verticalPosition, horizontal: preferences.horizontalPosition, width: rect.width, height: rect.height, moved: false };
    box.setPointerCapture?.(event.pointerId); event.stopPropagation();
  });
  box.addEventListener('pointermove', event => {
    if (!captionDrag || event.pointerId !== captionDrag.id) return;
    const dx = event.clientX - captionDrag.x, dy = event.clientY - captionDrag.y;
    if (!captionDrag.moved && Math.hypot(dx, dy) < 5) return;
    captionDrag.moved = true; event.preventDefault(); event.stopPropagation();
    preferences.verticalPosition = Math.round(Math.max(0, Math.min(100, captionDrag.vertical - dy / captionDrag.height * 100)));
    preferences.horizontalPosition = Math.max(0, Math.min(100, captionDrag.horizontal + dx / captionDrag.width * 100));
    position.value = String(preferences.verticalPosition); positionValue.textContent = `${preferences.verticalPosition}%`;
    renderDirty = true; positionCaption();
  });
  function endCaptionDrag(event) {
    if (!captionDrag || event.pointerId !== captionDrag.id) return;
    const moved = captionDrag.moved; captionDrag = null;
    if (box.hasPointerCapture?.(event.pointerId)) box.releasePointerCapture(event.pointerId);
    event.stopPropagation();
    if (moved) savePreferences();
  }
  box.addEventListener('pointerup', endCaptionDrag);
  box.addEventListener('pointercancel', endCaptionDrag);
  box.addEventListener('click', event => event.stopPropagation());
  document.documentElement.append(overlay);
  const nativeCaptionStyle = document.createElement('style');
  document.documentElement.append(nativeCaptionStyle);
  function applyPreferences() {
    renderDirty = true;
    narrationToggle.checked = preferences.narrationEnabled;
    narrationVoice.value = preferences.narrationVoice;
    narrationMute.checked = preferences.narrationMuteOriginal;
    narrationRate.value = String(preferences.narrationRate);
    narrationHighlight.checked = preferences.narrationHighlight;
    narrationDictionary.value = preferences.narrationDictionary;
    narrator.configure(preferences);
    autoToggle.checked = preferences.autoTranslate;
    size.value = String(preferences.fontSize); color.value = preferences.fontColor;
    position.value = String(preferences.verticalPosition); positionValue.textContent = `${preferences.verticalPosition}%`;
    burmese.style.fontSize = `${preferences.fontSize}px`; burmese.style.lineHeight = '1.7'; burmese.style.color = preferences.fontColor;
    nativeCaptionStyle.textContent = visible ? '[data-purpose="captions-cue-text"]{opacity:0!important;text-shadow:none!important}video::cue{color:transparent!important;background:transparent!important;text-shadow:none!important}' + (translations.size && previewPlayer() ? '[role="dialog"] [data-purpose="media-player-container"] [class*="_caption-container_"]{opacity:0!important}' : '') : '';
  }
  async function savePreferences() {
    preferences = SubtitleCore.preferences({ ...preferences, autoTranslate: autoToggle.checked, fontSize: Number(size.value), fontColor: color.value, verticalPosition: Number(position.value), narrationEnabled: narrationToggle.checked, narrationVoice: narrationVoice.value, narrationMuteOriginal: narrationMute.checked, narrationRate: Number(narrationRate.value), narrationHighlight: narrationHighlight.checked, narrationDictionary: narrationDictionary.value });
    applyPreferences();
    try {
      const response = await chrome.runtime.sendMessage({ type: 'SET_PREFERENCES', preferences });
      if (!response?.ok) throw new Error();
    } catch { status.textContent = 'Could not save subtitle settings.'; }
  }
  size.addEventListener('change', savePreferences);
  color.addEventListener('input', () => { burmese.style.color = color.value; });
  color.addEventListener('change', savePreferences);
  position.addEventListener('input', () => {
    renderDirty = true;
    preferences.verticalPosition = Number(position.value);
    positionValue.textContent = `${preferences.verticalPosition}%`;
  });
  position.addEventListener('change', savePreferences);
  autoToggle.addEventListener('change', () => {
    if (!autoToggle.checked) { autoStarted = true; cancel(); }
    else { autoStarted = false; autoAttempts = 0; nextAutoAt = Date.now(); }
    savePreferences();
  });
  chrome.runtime.sendMessage({ type: 'GET_PREFERENCES' }).then(response => {
    if (response?.ok) preferences = SubtitleCore.preferences(response.preferences);
  }).catch(() => {}).finally(() => { settingsReady = true; applyPreferences(); });
  function restoreTrack() { if (ownedTrack?.mode === 'hidden') ownedTrack.mode = 'disabled'; ownedTrack = null; }
  function cancel() {
    narrator.reset();
    if (browserJobId) { chrome.runtime.sendMessage({ type: 'WEB_CANCEL', id: browserJobId }).catch(() => {}); browserJobId = null; }
    if (waitingForFullSrt) announceError();
    waitingForFullSrt = false;
    generation++; running = false; start.disabled = false; stop.disabled = true;
  }
  document.addEventListener('play', event => {
    if (waitingForFullSrt && event.target === video) { video.pause(); announcePending(); }
  }, true);
  function reset() {
    lessonEpoch++;
    autoBusy = false; discovering = null;
    courseraFile = null; udemyFile = null;
    failedPreviewCaption = ''; previewCaptionRefreshes = 0; latePreviewWake = ''; completePreviewFile = null;
    previewMetadataScan = { at: 0, asset: '', url: '' };
    cancel(); restoreTrack(); cues = []; translations.clear(); clearReady(); imported = false; file.value = ''; fileName.textContent = 'No file selected.'; lastCaptionIndex = -1;
    autoStarted = false; autoAttempts = 0; nextAutoAt = Date.now() + 1800;
    status.textContent = 'New lecture — waiting for subtitles.';
    applyPreferences();
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('button');
    const dialog = button?.closest('[role="dialog"]');
    if (!dialog?.querySelector('[data-purpose="media-player-container"]') || !button.matches('[class*="__preview-row"]') || button.matches('[class*="__current-preview-row"]')) return;
    // Preview item selection and closing the modal invalidate the old job before
    // its video element/source changes (the course URL stays the same).
    previewSource.begin(performance.now(), video?.currentSrc || '');
    previewSelection++;
    reset(); overlay.style.display = 'none';
  }, true);
  async function previewSubtitles() {
    if (!previewPlayer()) return [];
    const identity = mediaIdentity(video);
    if (completePreviewFile?.identity === identity) return completePreviewFile.cues.slice();
    const url = previewCaptionUrl();
    if (!url) return [];
    const reply = await chrome.runtime.sendMessage({ type: 'FETCH_CAPTION', url });
    if (!reply?.ok) { failedPreviewCaption = url; throw new Error(reply?.error || 'Preview မူရင်းစာတန်းဖိုင်ကို မရယူနိုင်ပါ။'); }
    failedPreviewCaption = '';
    const parsed = SubtitleCore.parseSubtitles(reply.text);
    if (!parsed.length) throw new Error('Preview စာတန်းဖိုင်ထဲတွင် timestamp ပါသော စာတန်းများ မတွေ့ပါ။');
    if (identity !== mediaIdentity(video)) return [];
    completePreviewFile = { identity, cues: parsed };
    return parsed;
  }
  function previewCaptionUrl() {
    if (!previewPlayer()) return '';
    // A track attached to this exact video is stronger evidence than page-wide
    // resource history, and can exist before the player loads captions itself.
    for (const track of video.querySelectorAll('track')) {
      const url = PreviewSubtitleSource.englishCaptionUrl({ src: track.src, srclang: track.srclang, label: track.label });
      if (url) return url;
    }
    const asset = PreviewSubtitleSource.mediaAssetId(video.currentSrc);
    if (asset) {
      if (previewMetadataScan.asset !== asset || Date.now() - previewMetadataScan.at >= 2000) {
        previewMetadataScan = { at: Date.now(), asset, url: '' };
        const nodes = Array.from(document.querySelectorAll('[data-module-args],script[type="application/json"]')).slice(0, 20);
        for (const node of nodes) {
          const raw = node.getAttribute?.('data-module-args') || node.textContent;
          const url = PreviewSubtitleSource.metadataCaption(raw, video.currentSrc);
          if (url) { previewMetadataScan.url = url; break; }
        }
      }
      if (previewMetadataScan.url) return previewMetadataScan.url;
    }
    return previewSource.forSource(video.currentSrc);
  }
  async function courseraSubtitles() {
    if (!video) return [];
    const source = video.currentSrc;
    const url = CourseraSubtitleSource.subtitleUrl(Array.from(video.querySelectorAll('track')), location.href);
    if (!url) return [];
    if (courseraFile?.url === url && courseraFile.source === source) return courseraFile.cues.slice();
    const response = await fetch(url, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Coursera မူရင်းစာတန်းဖိုင်ကို မရယူနိုင်ပါ။ သင်ခန်းစာကြည့်ခွင့်နှင့် login ကို စစ်ပါ။');
    const text = await response.text();
    if (text.length > 2000000) throw new Error('The complete subtitle file is too large.');
    const parsed = SubtitleCore.parseSubtitles(text);
    if (!parsed.length) throw new Error('Coursera ဖိုင်ထဲတွင် timestamp ပါသော စာတန်းများ မတွေ့ပါ။');
    if (video?.currentSrc === source) courseraFile = { url, source, cues: parsed };
    return parsed;
  }
  function readTrack() {
    if (!video) return [];
    const tracks = Array.from(video.textTracks);
    const track = tracks.find(t => /^en(?:-|$)/i.test(t.language) && ['subtitles', 'captions'].includes(t.kind)) || tracks.find(t => /english/i.test(t.label));
    if (!track) return readTranscript();
    if (track.mode === 'disabled') { track.mode = 'hidden'; ownedTrack = track; }
    return Array.from(track.cues || []).map(c => ({ start: c.startTime, end: c.endTime, text: SubtitleCore.parseSubtitles(`00:00:00.000 --> 00:00:01.000\n${c.text}`)[0]?.text || '' })).filter(c => c.text && c.end > c.start).sort((a, b) => a.start - b.start);
  }
  function transcriptNodes() {
    return Array.from(document.querySelectorAll('[data-purpose="transcript-cue"], [data-purpose="transcript-cue-active"]'));
  }
  function readTranscript() {
    return transcriptNodes().map(node => ({ text: node.querySelector('[data-purpose="cue-text"]')?.textContent.trim() || node.textContent.trim(), transcript: true })).filter(c => c.text);
  }
  function transcriptIndex() {
    const nodes = transcriptNodes();
    const index = nodes.findIndex(node => node.getAttribute('data-purpose') === 'transcript-cue-active');
    const caption = document.querySelector('[data-purpose="captions-cue-text"]');
    if (!caption || !caption.getClientRects().length || getComputedStyle(caption).visibility === 'hidden') return -1;
    const selectedLanguage = document.querySelector('[data-purpose="captions-dropdown-menu"] [aria-checked="true"]')?.textContent.trim();
    if (selectedLanguage && !/^English(?:\s|$)/i.test(selectedLanguage)) return -1;
    const hint = index >= 0 && nodes.length === cues.length && nodes.every((node, i) => node.textContent.trim() === cues[i].text) ? index : lastCaptionIndex;
    const matched = SubtitleCore.captionIndex(cues, caption.textContent, hint);
    if (matched >= 0) lastCaptionIndex = matched;
    return matched;
  }
  async function captureTranscript(token) {
    const existing = readTranscript();
    if (existing.length) return existing;
    const button = document.querySelector('[data-purpose="transcript-toggle"]');
    if (!button) return [];
    let sidebar = document.querySelector('[data-purpose="sidebar-button-close"]')?.parentElement;
    while (sidebar && !sidebar.querySelector('[role="tab"]')) sidebar = sidebar.parentElement;
    const previousTab = sidebar?.querySelector('[role="tab"][aria-selected="true"]');
    const previousLocation = location.pathname;
    button.click();
    try {
      // Wait only for the player to render its own transcript, never guess timings.
      for (let attempt = 0; attempt < 40; attempt++) {
        if (token !== generation || location.pathname !== previousLocation) return [];
        const found = readTranscript();
        if (found.length) return found;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return [];
    } finally {
      if (token === generation && location.pathname === previousLocation) {
        // Restore the user's previous sidebar or close the temporary transcript.
        if (previousTab?.isConnected && !/Transcript/i.test(previousTab.textContent)) previousTab.click();
        else document.querySelector('[data-purpose="sidebar-button-close"]')?.click();
      }
    }
  }
  async function discoverOnce() {
    if (!video) { status.textContent = 'Open a Udemy lecture video first.'; return; }
    if (running) return;
    const token = ++generation;
    let found = [];
    if (previewPlayer()) {
      status.textContent = 'Preview မူရင်းစာတန်းဖိုင်အပြည့် ရယူနေပါသည်…';
      found = await previewSubtitles();
      // A live TextTrack/transcript can contain only the currently loaded cues.
      // Wait for the complete preview file instead of translating that fragment.
      if (!found.length) { if (token === generation) status.textContent = 'Preview စာတန်းဖိုင်အပြည့်ကို စောင့်နေပါသည်။ English captions ဖွင့်ထားပါ။ ဖိုင်ရလာလျှင် အလိုအလျောက် ဆက်လုပ်ပါမည်။'; return; }
    } else found = isCoursera ? await courseraSubtitles() : method.value !== 'api' ? await timedSubtitles() : readTrack();
    if (!found.length) {
      status.textContent = 'Finding English subtitles…';
      for (const track of video.querySelectorAll('track')) {
        if (!/^en(?:-|$)/i.test(track.srclang) && !/english/i.test(track.label)) continue;
        try {
          const url = new URL(track.src);
          if (url.protocol !== 'https:') continue;
          const response = await fetch(url.href, { signal: AbortSignal.timeout(8000) });
          if (response.ok) found = SubtitleCore.parseSubtitles(await response.text());
          if (found.length) break;
        } catch { /* TextTrack may become available after the player's own load. */ }
      }
      if (!found.length) found = readTrack();
    }
    if (!found.length && token === generation) {
      status.textContent = 'Reading the transcript…';
      found = await captureTranscript(token);
    }
    if (token !== generation) return;
    if (found.length) {
      cues = found; imported = false; translations.clear(); clearReady(); lastCaptionIndex = -1;
      status.textContent = `Found ${cues.length} English subtitle lines. Click Translate.`;
    } else status.textContent = 'Select English captions and try again, or import a .vtt / .srt file.';
  }
  function discover() {
    if (discovering) return discovering;
    const job = discoverOnce();
    discovering = job;
    return job.finally(() => { if (discovering === job) discovering = null; });
  }
  async function timedSubtitles() {
    if (isCoursera && !imported) {
      const parsed = await courseraSubtitles();
      if (!parsed.length) throw new Error('Coursera video ၏ English စာတန်း မရသေးပါ။ English captions ဖွင့်ပြီး ပြန်စမ်းပါ။');
      return parsed;
    }
    if (previewPlayer() && !imported) {
      const parsed = await previewSubtitles();
      if (!parsed.length) throw new Error('Preview စာတန်းဖိုင် မရသေးပါ။ English captions ဖွင့်ပြီး Find subtitles ပြန်နှိပ်ပါ။');
      return parsed;
    }
    if (imported && cues.length && cues.every(c => Number.isFinite(c.start) && c.end > c.start)) return cues.slice();
    const lessonPath = location.pathname, epoch = lessonEpoch;
    if (udemyFile?.path === lessonPath) return udemyFile.cues.slice();
    const lecture = location.pathname.match(/\/lecture\/(\d+)/)?.[1];
    const slug = location.pathname.match(/\/course\/([^/]+)/)?.[1];
    if (!lecture || !slug) throw new Error('Open a Udemy lecture or import its original SRT file.');
    // Use the signed-in lecture metadata to obtain real caption timings; never infer them from transcript text.
    const courseResponse = await fetch(`/api-2.0/courses/${encodeURIComponent(slug)}/?fields[course]=id`, { credentials: 'same-origin', signal: AbortSignal.timeout(15000) });
    if (!courseResponse.ok) throw new Error('Could not read Udemy caption metadata. Import the lecture’s original .srt / .vtt file.');
    const course = await courseResponse.json();
    if (!Number.isSafeInteger(course.id)) throw new Error('Could not identify this course. Import its original .srt / .vtt file.');
    const response = await fetch(`/api-2.0/users/me/subscribed-courses/${course.id}/lectures/${lecture}/?fields[lecture]=asset&fields[asset]=captions`, { credentials: 'same-origin', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Udemy did not provide timestamped captions. Import the lecture’s original .srt / .vtt file.');
    const data = await response.json();
    const caption = data.asset?.captions?.find(c => /^en(?:[_-]|$)/i.test(c.locale_id || c.language || ''));
    if (!caption?.url) throw new Error('No English subtitle file was found. Import an English .srt / .vtt file.');
    const reply = await chrome.runtime.sendMessage({ type: 'FETCH_CAPTION', url: caption.url });
    if (!reply?.ok) throw new Error(reply?.error || 'Could not download the original captions. Import the .srt / .vtt file.');
    const parsed = SubtitleCore.parseSubtitles(reply.text);
    if (!parsed.length) throw new Error('Udemy returned no timestamped captions. Import the original .srt / .vtt file.');
    if (epoch === lessonEpoch && lessonPath === location.pathname) udemyFile = { path: lessonPath, cues: parsed };
    return parsed;
  }
  async function translateBrowser() {
    const token = ++generation;
    const lecturePath = location.pathname;
    running = true; start.disabled = true; stop.disabled = false;
    translations.clear(); clearReady();
    waitingForFullSrt = true; announcePending();
    if (video) video.pause();
    try {
      status.textContent = 'Preparing the complete lecture SRT file…';
      const snapshot = await timedSubtitles();
      if (token !== generation || lecturePath !== location.pathname) return;
      cues = snapshot;
      const result = await chrome.runtime.sendMessage({ type: 'WEB_START', cues: snapshot });
      if (!result?.ok) throw new Error(result?.error || 'Could not start Gemini browser translation.');
      if (token !== generation || lecturePath !== location.pathname) {
        if (result.id) chrome.runtime.sendMessage({ type: 'WEB_CANCEL', id: result.id }).catch(() => {});
        return;
      }
      let completed = result;
      browserJobId = result.id || null;
      while (!completed.done && token === generation) {
        status.textContent = method.value === 'n8n' ? 'The complete SRT is being translated on your server through n8n. No partial subtitles will be shown.' : 'The complete SRT is being translated in Gemini. Keep its tab open. No partial subtitles will be shown.';
        await new Promise(resolve => setTimeout(resolve, 1500));
        if (token !== generation) return;
        const reply = await chrome.runtime.sendMessage({ type: 'WEB_STATUS', id: browserJobId });
        if (!reply?.ok) throw new Error(reply?.error || 'Could not read Gemini translation status.');
        if (reply.state === 'error' || reply.state === 'cancelled') throw new Error(reply.error || 'Translation stopped.');
        if (reply.state === 'done') completed = { done: true, texts: reply.texts };
        else if (reply.status) status.textContent = reply.status;
      }
      if (token !== generation) return;
      const texts = SubtitleCore.validateTranslations(completed.texts.map((text, id) => ({ id, text })), snapshot.length);
      texts.forEach((text, i) => translations.set(i, text));
      applyPreferences();
      browserJobId = null;
      status.textContent = `${texts.length} / ${texts.length} subtitle lines ready${result.cached ? ' from cache' : ''}. Full SRT translation complete. Press Play to watch.`;
      announceReady(texts.length, result.cached);
    } catch (error) {
      if (token === generation) { status.textContent = error.message; announceError(); }
    } finally {
      if (token === generation) { waitingForFullSrt = false; browserJobId = null; running = false; start.disabled = false; stop.disabled = true; }
    }
  }
  async function translateCurrent() {
    if (running) return;
    const epoch = lessonEpoch;
    const provider = await chrome.runtime.sendMessage({ type: 'GET_PROVIDER' });
    if (epoch !== lessonEpoch) return;
    if (!provider?.ok) throw new Error('Could not load translation settings. Reload this lecture.');
    if (running) return;
    showMethod(provider.provider);
    if (provider.provider !== 'api') return translateBrowser();
    if (running) return;
    if (!cues.length) await discover();
    if (!cues.length || running) return;
    const token = ++generation;
    const snapshot = cues.slice();
    running = true; start.disabled = true; stop.disabled = false;
    clearReady();
    const batches = [];
    for (let i = 0; i < snapshot.length; i += 24) batches.push(i);
    const current = Math.max(0, snapshot[0]?.transcript ? transcriptIndex() : snapshot.findIndex(c => c.end > (video?.currentTime || 0)));
    const first = Math.floor(current / 24) * 24;
    batches.sort((a, b) => (a < first ? 1 : 0) - (b < first ? 1 : 0) || a - b);
    let completed = 0, cached = 0, providerNote = '';
    try {
      for (const offset of batches) {
        if (token !== generation) return;
        status.textContent = `Translating… ${completed} / ${snapshot.length} lines (24 lines/request; API requests spaced 30s)`;
        const batch = snapshot.slice(offset, offset + 24);
        const reply = await chrome.runtime.sendMessage({ type: 'TRANSLATE', texts: batch.map(c => c.text) });
        if (token !== generation) return;
        if (!reply?.ok) throw new Error(reply?.error || 'Could not connect to the extension. Reload the page.');
        if (reply.model) providerNote = ` Model: ${reply.model}${reply.fallback ? ' (fallback)' : ''}.${!reply.cached && Number.isInteger(reply.keyIndex) ? ` Key ${reply.keyIndex + 1}/${reply.keyCount}.` : ''}`;
        reply.texts.forEach((text, i) => translations.set(offset + i, text));
        completed += batch.length; if (reply.cached) cached += batch.length;
      }
      status.textContent = `${completed} subtitle lines ready. ${cached} loaded from cache.${providerNote}`;
      announceReady(completed, cached === completed);
    } catch (error) {
      if (token === generation) status.textContent = `${error.message} Completed translations have been saved.`;
    } finally {
      if (token === generation) { running = false; start.disabled = false; stop.disabled = true; }
    }
  }
  start.addEventListener('click', () => { autoStarted = true; translateCurrent().catch(error => { status.textContent = error.message; }); });
  stop.addEventListener('click', () => { autoStarted = true; cancel(); status.textContent = 'Stopped for this lecture. Automatic translation will resume on the next lecture.'; });
  scan.addEventListener('click', () => { if (!running) discover().catch(() => { status.textContent = 'Could not find subtitles. Try again.'; }); });
  hide.addEventListener('click', () => setPanelOpen(false, true));
  toggle.addEventListener('change', () => { visible = toggle.checked; applyPreferences(); });
  file.addEventListener('change', async () => {
    const selected = file.files[0]; if (!selected) return;
    fileName.textContent = selected.name;
    autoStarted = true; cancel(); const token = generation;
    if (selected.size > 5 * 1024 * 1024) { status.textContent = 'Choose a file smaller than 5 MB.'; return; }
    try {
      const parsed = SubtitleCore.parseSubtitles(await selected.text());
      if (token !== generation) return;
      if (!parsed.length) throw new Error('No timestamped subtitles found in the file.');
      cues = parsed; translations.clear(); clearReady(); imported = true;
      status.textContent = `Imported ${cues.length} subtitle lines. Make sure the file matches this video.`;
    } catch (error) { status.textContent = error.message; }
  });
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'SHOW_PANEL') setPanelOpen(true);
    if (message?.type === 'BROWSER_MODEL_CHANGED') browserModelChanged();
    if (message?.type === 'MODEL_CHANGED') {
      refreshMethod().catch(() => {});
      cancel(); translations.clear(); clearReady(); autoStarted = false; autoAttempts = 0; nextAutoAt = Date.now();
      overlay.style.display = 'none';
      status.textContent = 'Model settings changed. Preparing subtitles…';
    }
  });
  function browserModelChanged() {
    cancel(); translations.clear(); clearReady(); overlay.style.display = 'none'; autoStarted = true;
    refreshMethod().catch(() => {});
    status.textContent = 'Model ပြောင်းပြီးပါပြီ။ Translate ပြန်နှိပ်ပါ။';
  }
  async function ensureEnglish() {
    const menu = document.querySelector('[data-purpose="captions-dropdown-menu"]');
    const choices = Array.from(menu?.querySelectorAll('[role="menuitemradio"]') || []);
    const englishChoice = choices.find(node => /^English$/i.test(node.textContent.trim())) || choices.find(node => /^English\s/i.test(node.textContent.trim()));
    if (englishChoice && englishChoice.getAttribute('aria-checked') !== 'true') englishChoice.click();
  }
  async function automaticTranslation() {
    if (settingsReady && preferences.autoTranslate && !imported && !autoBusy && !running && !discovering && !cues.length && previewPlayer() && !previewCaptionUrl()) {
      if (previewEnglishSetup.step({ player: previewPlayer(), document, key: mediaIdentity(video), now: Date.now() })) return;
    }
    if (settingsReady && preferences.autoTranslate && autoStarted && !autoBusy && !running && !discovering && !imported && !cues.length && !failedPreviewCaption && previewPlayer()) {
      const available = previewCaptionUrl();
      if (available && available !== latePreviewWake) {
        latePreviewWake = available; autoStarted = false; autoAttempts = 0; nextAutoAt = Date.now() + 500;
      }
    }
    if (failedPreviewCaption && previewCaptionRefreshes < 1 && preferences.autoTranslate && !autoBusy && !running && !discovering && previewPlayer()) {
      const refreshed = previewCaptionUrl();
      if (refreshed && refreshed !== failedPreviewCaption) {
        failedPreviewCaption = ''; previewCaptionRefreshes++;
        autoStarted = false; autoAttempts = 0; nextAutoAt = Date.now() + 500;
      }
    }
    if (!settingsReady || !preferences.autoTranslate || autoStarted || autoBusy || imported || running || discovering || !video || Date.now() < nextAutoAt) return;
    const attempt = { epoch: lessonEpoch };
    autoBusy = attempt;
    const lesson = sourceUrl, currentVideo = video;
    try {
      await ensureEnglish();
      if (attempt.epoch !== lessonEpoch || sourceUrl !== lesson || video !== currentVideo) return;
      if (!cues.length) await discover();
      if (attempt.epoch !== lessonEpoch || sourceUrl !== lesson || video !== currentVideo || !preferences.autoTranslate || autoStarted) return;
      if (cues.length) { autoStarted = true; await translateCurrent(); }
      else {
        autoAttempts++;
        nextAutoAt = Date.now() + 5000;
        if (autoAttempts >= 3) autoStarted = true;
      }
    } catch (error) { if (attempt.epoch === lessonEpoch) { autoStarted = true; status.textContent = error.message; } }
    finally { if (autoBusy === attempt) autoBusy = false; }
  }
  document.addEventListener('scroll', () => { renderDirty = true; }, true);
  document.addEventListener('fullscreenchange', () => { renderDirty = true; });
  window.addEventListener('resize', () => { renderDirty = true; });
  let captionGroups = null, groupedSource = null, groupedGeneration = -1, groupedSize = -1;
  let pageKey = '', captionPageList = [];
  const captionMeasure = document.createElement('canvas').getContext?.('2d');
  setInterval(() => {
    const scanMedia = Date.now() - lastMediaCheck >= 1000 || location.pathname !== sourceUrl;
    if (scanMedia) lastMediaCheck = Date.now();
    const next = scanMedia ? Array.from(document.querySelectorAll('video')).find(v => v.getBoundingClientRect().width > 150) || null : video;
    if (scanMedia && next) {
      const rect = next.getBoundingClientRect(), bounds = [rect.left, rect.top, rect.width, rect.height].join(':');
      if (bounds !== lastVideoBounds) renderDirty = true;
      lastVideoBounds = bounds;
    }
    const nextSource = mediaIdentity(next);
    const samePreview = nextSource.startsWith('preview:') && nextSource === mediaSource && location.pathname === sourceUrl;
    if (samePreview && next !== video) {
      restoreTrack(); video = next; renderDirty = true; lastRendered = '';
    } else if (location.pathname !== sourceUrl || next !== video || nextSource !== mediaSource) {
      reset(); sourceUrl = location.pathname; video = next; mediaSource = nextSource;
    }
    automaticTranslation();
    if (groupedSource !== cues || groupedGeneration !== generation || groupedSize !== translations.size) {
      captionGroups = translations.size === cues.length && cues.length ? NaraNarration.groupCues(cues, translations) : null;
      groupedSource = cues; groupedGeneration = generation; groupedSize = translations.size;
    }
    const speechCues = captionGroups?.cues || cues, speechTexts = captionGroups?.texts || translations;
    const displayCues = speechCues, displayTexts = speechTexts;
    narrator.tick(video, speechCues, speechTexts);
    const speechMetrics = narrator.metrics();
    const metricsText = preferences.narrationEnabled ? `အသံပြင်ဆင်ရန် စောင့်ရမှု ${speechMetrics.buffers} ကြိမ် / ${(speechMetrics.waitMs / 1000).toFixed(1)} စက္ကန့် · ဖတ်ပြီးရန် ရပ်ပေးမှု ${speechMetrics.holds} ကြိမ်` : '';
    if (narrationMetrics.textContent !== metricsText) narrationMetrics.textContent = metricsText;
    if (waitingForFullSrt && video && !video.paused) video.pause();
    if (!video || !visible) { overlay.style.display = 'none'; return; }
    if (!cues.length && !imported && !running && !previewPlayer() && Date.now() - lastScan > 2000) {
      lastScan = Date.now(); const found = readTrack();
      if (found.length) { cues = found; status.textContent = `Found ${cues.length} English subtitle lines. Click Translate.`; }
    }
    // Paused lectures keep their cues in memory without rebuilding the same caption.
    const heldCaption = narrator.heldIndex();
    const spokenCaption = preferences.narrationHighlight ? narrator.spokenIndex() : -1;
    const frame = [video.currentTime, generation, translations.size, visible, heldCaption, spokenCaption].join(':');
    if (!renderDirty && frame === lastRendered) return;
    renderDirty = false; lastRendered = frame;
    const time = video.currentTime;
    const active = heldCaption >= 0 ? [heldCaption] : [];
    // Include overlapping cues and remove captions during silent gaps and after seeking.
    if (heldCaption >= 0) {
      // Keep the joined sentence's final page visible while speech finishes.
    } else if (displayCues[0]?.transcript) {
      const index = transcriptIndex();
      if (index >= 0) active.push(index);
    } else {
      for (let i = 0; i < displayCues.length; i++) {
        if (displayCues[i].start > time) break;
        if (time < displayCues[i].end) active.push(i);
      }
    }
    if (!active.length) { overlay.style.display = 'none'; return; }
    const fullscreen = document.fullscreenElement;
    if (fullscreen === video) { overlay.style.display = 'none'; return; }
    const parent = fullscreen || document.documentElement;
    if (overlay.parentElement !== parent) parent.append(overlay);
    const rect = video.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || rect.bottom < 0 || rect.top > innerHeight) { overlay.style.display = 'none'; return; }
    overlay.style.display = 'block'; overlay.style.left = `${rect.left}px`; overlay.style.width = `${rect.width}px`;
    const text = active.map(i => displayTexts.get(i) || '').filter(Boolean).join('\n');
    if (!text) { overlay.style.display = 'none'; return; }
    const lineWidth = Math.max(40, (rect.width - 56) * 0.95);
    const nextPageKey = [text, lineWidth, preferences.fontSize].join(':');
    if (pageKey !== nextPageKey) {
      if (captionMeasure) captionMeasure.font = `${preferences.fontSize}px "Myanmar Text", sans-serif`;
      captionPageList = NaraNarration.captionPages(text, lineWidth,
        value => captionMeasure ? captionMeasure.measureText(value).width : Array.from(value).length * preferences.fontSize);
      pageKey = nextPageKey;
    }
    const startTime = Math.min(...active.map(i => displayCues[i].start)), endTime = Math.max(...active.map(i => displayCues[i].end));
    const pageText = NaraNarration.captionPage(captionPageList, time, startTime, endTime, heldCaption >= 0);
    if (burmese.textContent !== pageText) burmese.textContent = pageText;
    burmese.style.color = spokenCaption >= 0 && active.some(i => spokenCaption >= (displayCues[i].firstIndex ?? i) && spokenCaption <= (displayCues[i].lastIndex ?? i)) ? '#a5f3d1' : preferences.fontColor;
    // Keep the whole caption inside the video, even at either end of the slider.
    positionCaption();
  }, 250);
})();
