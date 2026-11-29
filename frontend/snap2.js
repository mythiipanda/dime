const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { window.localStorage.setItem('dime_client', '274d079c-2711-4b39-9382-6aab28d8016a'); });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);
  const threads = await page.evaluate(() => {
    const items = [...document.querySelectorAll('aside *, nav *, [class*=chat] *')].filter(el => /lakers team card/i.test(el.textContent || '') && el.children.length < 4);
    return items.slice(0, 2).map(el => el.textContent.trim().slice(0, 60));
  });
  console.log('thread rows found:', JSON.stringify(threads));
  const full = await page.evaluate(() => document.body.innerText);
  console.log('has-thread-in-sidebar:', /lakers team card/i.test(full));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/cerebras-final.png' });
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
