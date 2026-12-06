(() => {
  document.querySelector('#nara-connect').addEventListener('click', async () => {
    const status = document.querySelector('#nara-status');
    try {
      const allowed = await chrome.permissions.request({ origins: ['http://127.0.0.1/*'] });
      if (!allowed) throw new Error('Nara local helper ချိတ်ဆက်ခွင့် မရပါ။');
      status.textContent = 'Nara ကို စစ်နေပါသည်…';
      const result = await chrome.runtime.sendMessage({ type: 'NARA_HEALTH' });
      if (!result?.ok) throw new Error(result?.error || 'Start-Nara.bat ကို အရင်ဖွင့်ပါ။');
      status.textContent = 'Nara အသင့်ဖြစ်ပါပြီ။ သင်ခန်းစာတွင် မြန်မာစာတန်း ဖတ်ပြရန် ကို ဖွင့်ပါ။';
    } catch (error) { status.textContent = error.message; }
  });
})();
