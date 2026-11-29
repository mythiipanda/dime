const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { window.localStorage.setItem('dime_client', '5b6d0ab2-5d8c-4809-88b8-954af8bf2b57'); });
  await page.goto('http://localhost:3010/?tab=chat&thread=cefe9777-f989-4b2c-bb0d-8dc4eb9d0494', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(7000);
  const state = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('[aria-label^="Open in"], [title^="Open in"]')];
    return {
      openBtns: btns.length,
      openLabel: btns.map(b => b.getAttribute('aria-label') || b.getAttribute('title')).slice(0,3),
      figures: document.querySelectorAll('figure').length,
      tables: document.querySelectorAll('table').length,
    };
  });
  console.log('RELOAD STATE:', JSON.stringify(state));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/ultra-reload.png' });
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
