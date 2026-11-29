const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { window.localStorage.setItem('dime_client', '274d079c-2711-4b39-9382-6aab28d8016a'); });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);
  await page.evaluate(() => { const el = [...document.querySelectorAll('span')].find(s => /Show me the Lakers team card/.test(s.textContent)); el?.closest('a,button,div[role=button],li')?.click(); });
  await page.waitForTimeout(6000);
  const state = await page.evaluate(() => {
    const t = document.body.innerText;
    const btns = [...document.querySelectorAll('[aria-label^="Open in"], [title^="Open in"]')];
    return {
      openBtns: btns.length,
      openLabel: btns[0]?.getAttribute('aria-label') || '',
      figures: document.querySelectorAll('figure').length,
      answerLen: t.length,
      snippet: t.slice(0, 1500),
      hasError: /could not finish|no answer|error|timed out|quota/i.test(t),
    };
  });
  console.log(JSON.stringify({ openBtns: state.openBtns, openLabel: state.openLabel, figures: state.figures, hasError: state.hasError }));
  console.log('TEXT:', state.snippet.replace(/\n+/g, ' | ').slice(0, 900));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/cerebras-thread.png' });
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
