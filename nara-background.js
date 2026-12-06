// Nara is local only. Content scripts cannot choose an arbitrary server or read settings.
const naraOrigin = 'http://127.0.0.1:8766';
const naraVoices = ['shoon', 'thazin', 'ko-banyar', 'htet-myat'];
const naraPending = new Map();
function naraMessage(message, sender, respond) {
  if (!['NARA_HEALTH', 'NARA_SPEAK'].includes(message?.type) || sender.id !== chrome.runtime.id) return false;
  let page;
  try { page = new URL(sender.url); } catch { return false; }
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  const lesson = page.protocol === 'https:' && !page.port && (page.hostname === 'udemy.com' || page.hostname.endsWith('.udemy.com') || ['www.coursera.org', 'coursera.org'].includes(page.hostname));
  if (!popup && !lesson) return false;
  (async () => {
    if (!await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })) throw new Error('Extension popup မှာ Connect Nara ကို အရင်နှိပ်ပါ။');
    if (message.type === 'NARA_HEALTH') {
      const response = await fetch(naraOrigin + '/health', { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000) });
      const result = await response.json();
      if (!response.ok || result.service !== 'udemy-nara' || !result.ok) throw new Error('Nara model အသင့်မဖြစ်သေးပါ။');
      return { voices: naraVoices };
    }
    if (typeof message.text !== 'string' || !message.text.trim() || message.text.length > 4000 || !naraVoices.includes(message.voice)) throw new Error('Invalid Nara speech request.');
    const key = await digest(message.voice + '\n' + message.text);
    if (naraPending.has(key)) return naraPending.get(key);
    if (naraPending.size >= 4) throw new Error('Nara အလုပ်များနေပါသည်။ ခဏစောင့်ပြီး ပြန်ဖွင့်ပါ။');
    const work = (async () => {
      const response = await fetch(naraOrigin + '/synthesize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: message.voice, text: message.text }),
        credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000)
      });
      if (!response.ok) throw new Error(`Nara အသံထုတ်မရပါ (HTTP ${response.status})။ Start-Nara ကို စစ်ပါ။`);
      if (!/^audio\/wav\b/.test(response.headers.get('content-type') || '')) throw new Error('Invalid Nara audio response.');
      if (Number(response.headers.get('content-length')) > 4 * 1024 * 1024) throw new Error('Nara clip is too large.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const seconds = Number(response.headers.get('x-nara-duration'));
      if (!bytes.length || bytes.length > 4 * 1024 * 1024 || !Number.isFinite(seconds) || seconds <= 0) throw new Error('Invalid Nara audio clip.');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
      return { audio: btoa(binary), seconds };
    })();
    naraPending.set(key, work);
    try { return await work; } finally { naraPending.delete(key); }
  })().then(result => respond({ ok: true, ...result }), error => respond({ ok: false, error: error.message === 'Failed to fetch' ? 'Nara မချိတ်ရသေးပါ။ Start-Nara.bat ကို အရင်ဖွင့်ပါ။' : error.message }));
  return true;
}
