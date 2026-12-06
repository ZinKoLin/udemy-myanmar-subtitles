(function (root) {
  'use strict';
  function createEnglishCaptionSetup() {
    let state = { key: '', done: false, actions: 0, nextAt: 0, opener: null };
    const visible = node => node && (!node.getClientRects || node.getClientRects().length > 0);
    const label = node => (node.getAttribute?.('aria-label') || node.textContent || '').trim();
    return {
      step({ player, document: doc, key, now }) {
        if (!player) return false;
        if (state.key !== key) state = { key, done: false, actions: 0, nextAt: 0, opener: null };
        if (state.done) return false;
        if (now < state.nextAt) return true;
        const choices = Array.from(doc.querySelectorAll('[role="menuitemradio"]')).filter(visible);
        const english = choices.find(n => /^English(?:\s|$)/i.test(label(n)));
        if (english) {
          if (english.getAttribute('aria-checked') !== 'true') english.click();
          state.done = true;
          if (state.opener?.isConnected !== false && Array.from(doc.querySelectorAll('[role="menuitemradio"]')).some(visible)) state.opener?.click();
          return false;
        }
        if (choices.length || state.actions >= 6) { state.done = true; return false; }
        const captions = Array.from(doc.querySelectorAll('[role="menuitem"]')).find(n => visible(n) && /^Captions$/i.test(label(n)));
        if (captions) captions.click();
        else {
          const buttons = Array.from(player.querySelectorAll?.('button') || []).filter(visible);
          const opener = buttons.find(n => /^Captions$/i.test(label(n))) || buttons.find(n => /^More$/i.test(label(n)));
          if (!opener) return false;
          if (!state.opener) { state.opener = opener; opener.click(); }
        }
        state.actions++; state.nextAt = now + 400;
        return true;
      }
    };
  }
  function englishCaptionUrl(caption) {
    const language = caption?.locale_id || caption?.language || caption?.srclang || '';
    if (!/^en(?:[_-]|$)/i.test(language) && !/^English(?:\s|$)/i.test(caption?.label || '')) return '';
    try {
      const url = new URL(caption.url || caption.src);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.endsWith('.udemycdn.com') && /\.(?:vtt|srt)$/i.test(url.pathname) ? url.href : '';
    } catch { return ''; }
  }
  function mediaAssetId(source) {
    try {
      const url = new URL(source);
      return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.endsWith('.udemycdn.com') ? url.pathname.match(/^\/mp4\/(\d+)\//)?.[1] || '' : '';
    } catch { return ''; }
  }
  function metadataCaption(raw, source) {
    const id = mediaAssetId(source);
    if (!id || (typeof raw === 'string' && raw.length > 1000000)) return '';
    let root;
    try { root = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return ''; }
    const queue = [root], visited = new Set();
    for (let n = 0; n < queue.length && n < 5000; n++) {
      const node = queue[n];
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);
      if ((String(node.id) === id || String(node.asset_id) === id) && Array.isArray(node.captions)) {
        const choices = node.captions.map(englishCaptionUrl).filter(Boolean);
        if (choices.length) return choices[0];
      }
      for (const child of Object.values(node)) if (child && typeof child === 'object' && queue.length < 5000) queue.push(child);
    }
    return '';
  }
  function captionResource(entry) {
    try {
      const url = new URL(entry.name);
      const match = url.pathname.match(/^\/(\d+)\/en(?:[_-][a-z]{2})?\/[^/]+\.vtt$/i);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.endsWith('.udemycdn.com') || !match || !Number.isFinite(entry.startTime)) return null;
      return { url: url.href, asset: match[1], startTime: entry.startTime };
    } catch { return null; }
  }
  function create() {
    let entries = [], floor = 0, source = '', selected = '', waitingFor = null;
    const used = new Set();
    return {
      observe(resources) {
        for (const resource of resources) {
          const entry = captionResource(resource);
          if (!entry || entry.startTime < floor) continue;
          const key = `${entry.startTime}:${entry.url}`;
          if (!entries.some(e => e.key === key)) entries.push({ ...entry, key });
        }
        entries.sort((a, b) => a.startTime - b.startTime);
        entries = entries.slice(-8);
      },
      begin(time, previousSource) {
        floor = time; entries = []; used.clear(); selected = ''; source = '';
        waitingFor = previousSource || null;
      },
      forSource(currentSource) {
        if (!currentSource || currentSource === waitingFor) return '';
        waitingFor = null;
        if (source !== currentSource) { source = currentSource; selected = ''; }
        if (selected) {
          // The player refreshes signed URLs without changing the video/blob.
          // Refresh only this exact caption file, never another preview asset.
          const current = new URL(selected);
          const expiry = url => Number(new URL(url).searchParams.get('Expires')) || 0;
          const replacements = entries.filter(e => new URL(e.url).origin === current.origin && new URL(e.url).pathname === current.pathname && expiry(e.url) >= expiry(selected));
          const latest = replacements.sort((a, b) => expiry(a.url) - expiry(b.url) || a.startTime - b.startTime).at(-1);
          if (latest) { selected = latest.url; used.add(latest.key); }
          for (const key of used) if (!entries.some(e => e.key === key)) used.delete(key);
          return selected;
        }
        const candidates = entries.filter(e => !used.has(e.key));
        // Ambiguous resources must never put another video's subtitles on screen.
        if (!candidates.length || new Set(candidates.map(e => e.asset)).size !== 1) return '';
        const latest = candidates[candidates.length - 1];
        for (const entry of entries) used.add(entry.key);
        // Both collections remain bounded for long course-preview sessions.
        for (const key of used) if (!entries.some(e => e.key === key)) used.delete(key);
        selected = latest.url;
        return selected;
      }
    };
  }
  const api = { captionResource, create, englishCaptionUrl, mediaAssetId, metadataCaption, createEnglishCaptionSetup };
  root.PreviewSubtitleSource = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
