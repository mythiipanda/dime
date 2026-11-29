const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);
  const state = await page.evaluate(() => {
    const t = document.body.innerText.slice(0, 3000);
    const btns = [...document.querySelectorAll('[aria-label^="Open in"], [title^="Open in"]')];
    return {
      openBtns: btns.length,
      openLabel: btns[0]?.getAttribute('aria-label') || '',
      figures: document.querySelectorAll('figure').length,
      text: t,
    };
  });
  console.log('openBtns:', state.openBtns, 'label:', state.openLabel, 'figures:', state.figures);
  console.log('TEXT:', state.text.slice(0, 1200));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/live-state.png' });
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
