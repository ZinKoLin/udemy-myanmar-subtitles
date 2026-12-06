(function(root) {
  // Original cues remain intact for translation/cache and English SRT export.
  function groupCues(cues, texts) {
    const grouped = [], translated = new Map();
    for (let i = 0; i < cues.length;) {
      const first = cues[i], parts = [texts.get(i) || ''];
      let last = i, end = first.end;
      while (last + 1 < cues.length && parts.length < 6) {
        const next = cues[last + 1], nextText = texts.get(last + 1) || '';
        const span = end - first.start;
        // The source sentence is authoritative: a translation can add a full
        // stop to a fragment even when the original sentence continues.
        const source = String(cues[last].text || '').trim();
        const ended = /[A-Za-z]/.test(source) ? /[.!?]["'\u2019\u201d)\]]*\s*$/.test(source) : /[။!?]\s*$/.test(parts.at(-1));
        if (span >= 16 || (span >= 3.5 && ended)) break;
        // Never bridge silence, overlaps, transcript-only cues, or a long next cue.
        if (first.transcript || next.transcript || next.start < end || next.start - end > 0.45 ||
            next.end - first.start > 16 || !nextText ||
            parts.join(' ').length + nextText.length + 1 > 480) break;
        parts.push(nextText); end = next.end; last++;
      }
      grouped.push({ ...first, end, firstIndex: i, lastIndex: last, weights: parts.map(x => Math.max(1, x.length)) });
      translated.set(grouped.length - 1, parts.join(' '));
      i = last + 1;
    }
    return { cues: grouped, texts: translated };
  }
  function captionPages(text, width, measure) {
    const graphemes = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('my', { granularity: 'grapheme' }).segment(text), x => x.segment)
      : Array.from(text);
    const lines = []; let line = '';
    for (const part of graphemes) {
      if (part === '\n' || (line && measure(line + part) > width)) {
        lines.push(line.trim()); line = part === '\n' ? '' : part;
      } else line += part;
    }
    if (line.trim()) lines.push(line.trim());
    const pages = [];
    for (let i = 0; i < lines.length; i += 2) pages.push(lines.slice(i, i + 2).join('\n'));
    return pages.length ? pages : [''];
  }
  function captionPage(pages, time, start, end, held = false) {
    const progress = Math.max(0, Math.min(1, (time - start) / Math.max(0.001, end - start)));
    return pages[held ? pages.length - 1 : Math.min(pages.length - 1, Math.floor(progress * pages.length))];
  }
  function pronounce(text, dictionary) {
    const abbreviations = new Set('IT AWS API EC2 EBS ECS EKS EGS S3 IAM VPC RDS SDK CLI CPU GPU RAM URL HTTP HTTPS JSON DNS IP MFA ASG ELB ALB NLB SSH SSL TLS TCP UDP CIDR NAT AZ AMI EFS FSx SQS SNS SES ACM ARN TTL KMS SQL'.toLowerCase().split(' '));
    const names = { A:'အေ', B:'ဘီ', C:'စီ', D:'ဒီ', E:'အီး', F:'အက်ဖ်', G:'ဂျီ', H:'အိတ်ချ်', I:'အိုင်', J:'ဂျေ', K:'ကေ', L:'အယ်လ်', M:'အမ်', N:'အန်', O:'အို', P:'ပီ', Q:'ကျူ', R:'အာ', S:'အက်စ်', T:'တီ', U:'ယူ', V:'ဗီ', W:'ဒဗလျူ', X:'အိတ်စ်', Y:'ဝိုင်', Z:'ဇက်', 0:'ဇီးရိုး', 1:'ဝမ်း', 2:'တူး', 3:'သရီး', 4:'ဖိုး', 5:'ဖိုက်ဗ်', 6:'ဆစ်စ်', 7:'ဆဲဗင်း', 8:'အိတ်', 9:'နိုင်း' };
    const entries = String(dictionary || '').split(/\r?\n/).slice(0, 30).map(line => {
      const at = line.indexOf('='); return at > 0 ? [line.slice(0, at).trim(), line.slice(at + 1).trim()] : [];
    }).filter(([key, value]) => key && value && key.length <= 80 && value.length <= 160);
    const values = new Map(entries.map(([key, value]) => [key.toLowerCase(), value]));
    const pattern = [...new Set([...values.keys(), ...abbreviations])].sort((a,b) => b.length-a.length).map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return text.replace(new RegExp(pattern, 'giu'), (match, offset, source) => {
      const before = Array.from(source.slice(0, offset)).at(-1) || '', after = Array.from(source.slice(offset + match.length))[0] || '';
      // Burmese suffixes may touch an acronym (ITနယ်ပယ်); Latin words and
      // identifiers must remain intact (itself, Pythonic, APIs).
      if (/[\p{Script=Latin}\p{N}_]/u.test(before) || /[\p{Script=Latin}\p{N}_]/u.test(after)) return match;
      const key = match.toLowerCase();
      if (values.has(key)) return values.get(key); // Never rewrite custom output.
      if (key === 'it' && match !== 'IT') return match; // Preserve the pronoun it/It.
      return Array.from(match.toUpperCase(), letter => names[letter]).join(' ');
    });
  }
  function create({ request, makeAudio, disposeAudio, status, schedule = setTimeout, unschedule = clearTimeout }) {
    let enabled = false, voice = 'thazin', muteOriginal = true, video = null;
    let rate = 1, dictionary = '', waitStarted = null;
    const metrics = { requests: 0, buffers: 0, waitMs: 0, holds: 0 };
    let epoch = 0, cache = new Map(), active = null, buffering = false, holding = null;
    let ownPause = false, muted = null, failed = false, boundaryTimer = null;
    function clearBoundary() { if (boundaryTimer !== null) unschedule(boundaryTimer); boundaryTimer = null; }
    function stopActive() { clearBoundary(); if (active) active.audio.pause(); active = null; }
    function restoreMute() { if (muted && muted.video.muted === true) muted.video.muted = muted.was; muted = null; }
    function clear() {
      epoch++; buffering = false; waitStarted = null; holding = null; ownPause = false; failed = false; stopActive();
      for (const entry of cache.values()) if (entry.audio) disposeAudio(entry.audio);
      cache.clear(); restoreMute();
    }
    function configure(p) {
      const nextDictionary = p.narrationDictionary || '';
      if (enabled !== !!p.narrationEnabled || voice !== p.narrationVoice || muteOriginal !== p.narrationMuteOriginal || dictionary !== nextDictionary) clear();
      enabled = !!p.narrationEnabled; voice = p.narrationVoice || 'thazin'; muteOriginal = p.narrationMuteOriginal !== false;
      dictionary = nextDictionary; rate = [0.9, 1, 1.1].includes(Number(p.narrationRate)) ? Number(p.narrationRate) : 1;
      if (active) active.audio.playbackRate = rate;
      if (!enabled) status('');
    }
    function resumeBuffered() {
      if (waitStarted !== null) metrics.waitMs += Date.now() - waitStarted;
      waitStarted = null;
      buffering = false;
      const ticket = epoch;
      Promise.resolve(video.play()).catch(() => { if (ticket === epoch) status('ဆက်ကြည့်ရန် ဗီဒီယို၏ Play ကို နှိပ်ပါ။'); });
    }
    function fail(message) {
      const resume = buffering || !!holding;
      failed = true; holding = null; buffering = false; stopActive(); restoreMute(); status(message);
      if (resume) resumeBuffered();
    }
    function holdForSpeech(entry) {
      if (!enabled || !video || active !== entry || entry.finished || entry.audio.paused || video.paused) return;
      clearBoundary(); holding = entry; metrics.holds++; ownPause = true; video.pause();
      status('Nara ဖတ်ပြီးသည်အထိ ဗီဒီယိုကို ခဏရပ်ထားပါသည်။');
    }
    function scheduleBoundary(entry) {
      clearBoundary();
      if (!video || video.paused || entry.finished) return;
      const wait = Math.max(0, (entry.end - video.currentTime - 0.06) * 1000 / (video.playbackRate || 1));
      const ticket = epoch;
      boundaryTimer = schedule(() => {
        boundaryTimer = null;
        if (ticket !== epoch || active !== entry || !video || video.paused || entry.finished) return;
        if (video.currentTime < entry.end - 0.15) scheduleBoundary(entry);
        else holdForSpeech(entry);
      }, wait);
    }
    function ensure(index, cues, texts, keepIndex = index) {
      if (index < 0 || index >= cues.length || !texts.get(index)) return null;
      if (cache.has(index)) return cache.get(index);
      const entry = { index, cue: cues[index], end: cues[index].end, state: 'loading', audio: null, started: false, finished: false };
      cache.set(index, entry);
      for (const [id, old] of cache) {
        if (cache.size <= 3) break;
        if (id === index || id === keepIndex || (old === active && !old.finished)) continue;
        if (old.audio) disposeAudio(old.audio);
        cache.delete(id);
      }
      const ticket = epoch;
      const spokenText = pronounce(texts.get(index), dictionary), requestedVoice = voice;
      metrics.requests++;
      Promise.resolve().then(() => request(spokenText, requestedVoice)).then(result => {
        if (ticket !== epoch || cache.get(index) !== entry) return;
        if (!result?.ok) throw new Error(result?.error || 'Nara အသံထုတ်မရပါ။');
        if (!Number.isFinite(result.seconds) || result.seconds <= 0) throw new Error('Invalid Nara duration.');
        entry.audio = makeAudio(result.audio); entry.seconds = result.seconds; entry.state = 'ready';
        entry.audio.onended = () => {
          if (ticket !== epoch || cache.get(index) !== entry) return;
          entry.finished = true;
          if (active === entry) clearBoundary();
          if (holding === entry) { holding = null; status(''); resumeBuffered(); }
        };
        entry.audio.onerror = () => { if (ticket === epoch && active === entry) fail('Nara အသံဖွင့်မရပါ။ ပိတ်/ဖွင့်ပြီး ပြန်စမ်းပါ။'); };
      }).catch(error => {
        if (ticket !== epoch || cache.get(index) !== entry) return;
        entry.state = 'error'; entry.error = error.message;
      });
      return entry;
    }
    function tick(nextVideo, cues, texts) {
      if (video !== nextVideo) { clear(); video = nextVideo; }
      if (!enabled || !video || failed || video.seeking || !cues.length || texts.size !== cues.length) return;
      if (holding) return;
      const t = video.currentTime;
      const index = cues.findIndex(c => c.start <= t && t < c.end);
      if (active && !active.finished && index !== active.index && !active.audio.paused) {
        holdForSpeech(active); return;
      }
      const upcoming = index >= 0 ? index : cues.findIndex(c => c.start > t);
      const entry = ensure(upcoming, cues, texts);
      if (entry?.state === 'ready') {
        ensure(upcoming + 1, cues, texts, upcoming);
        if (!active || active === entry || active.finished) ensure(upcoming + 2, cues, texts, upcoming);
      }
      if (index < 0) { stopActive(); return; }
      if (entry?.state === 'error') { fail(entry.error); return; }
      if (entry?.state !== 'ready') {
        stopActive();
        if (!video.paused) { buffering = true; waitStarted = Date.now(); metrics.buffers++; ownPause = true; video.pause(); status('Nara အသံ ပြင်ဆင်နေပါသည်…'); }
        return;
      }
      if (buffering) { status(''); resumeBuffered(); return; }
      if (video.paused) { if (active) active.audio.pause(); return; }
      if (muteOriginal && !muted) { muted = { video, was: video.muted }; video.muted = true; }
      if (!muteOriginal) restoreMute();
      if (active !== entry) { stopActive(); active = entry; }
      if (entry.finished || entry.audio.ended) return;
      entry.audio.playbackRate = rate;
      entry.audio.preservesPitch = true;
      if (entry.audio.paused) {
        if (!entry.started) { entry.audio.currentTime = 0; entry.started = true; }
        const ticket = epoch;
        Promise.resolve(entry.audio.play()).then(() => {
          if (ticket === epoch && active === entry && !holding) status('');
        }).catch(() => {
          if (ticket !== epoch || active !== entry || video?.paused) return;
          fail('အသံဖွင့်မရပါ။ Nara ကို ပိတ်/ဖွင့်ပြီး Play ပြန်နှိပ်ပါ။');
        });
        scheduleBoundary(entry);
      }
    }
    function pause(target) {
      if (target !== video) return;
      if (ownPause) { ownPause = false; return; }
      buffering = false; waitStarted = null; holding = null; clearBoundary();
      if (active) active.audio.pause();
    }
    function seek(target) {
      if (target !== video) return;
      buffering = false; waitStarted = null; holding = null; ownPause = false; stopActive();
      for (const entry of cache.values()) {
        entry.started = false; entry.finished = false;
        if (entry.audio) entry.audio.currentTime = 0;
      }
    }
    function rateChange(target) { if (target === video && active && !holding) scheduleBoundary(active); }
    function spokenIndex() {
      if (!active || active.finished || active.audio.paused) return -1;
      const weights = active.cue.weights || [1], total = weights.reduce((a,b) => a+b, 0);
      const position = Math.min(0.999999, Math.max(0, active.audio.currentTime / active.seconds)) * total;
      let sum = 0;
      for (let i = 0; i < weights.length; i++) { sum += weights[i]; if (position < sum) return (active.cue.firstIndex ?? active.index) + i; }
      return -1;
    }
    return { configure, tick, pause, seek, rateChange, spokenIndex, metrics: () => ({ ...metrics }), heldIndex: () => holding?.index ?? -1, reset: clear,
      dispose() { enabled = false; clear(); } };
  }
  root.NaraNarration = { create, groupCues, captionPages, captionPage, pronounce };
  if (typeof module !== 'undefined') module.exports = { create, groupCues, captionPages, captionPage, pronounce };
})(globalThis);
