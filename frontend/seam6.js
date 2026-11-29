const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3500);
  await page.evaluate(() => {
    const sel = document.querySelector('select');
    if (sel) {
      const opts = [...sel.options].map(o => o.value);
      const lightning = opts.find(v => /lightning/i.test(v));
      if (lightning) { sel.value = lightning; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    }
  });
  const ta = await page.$('.composer-dock textarea, textarea');
  await ta.fill('Show me the Lakers team card with their cap situation');
  await page.keyboard.press('Enter');
  console.log('sent');
  const deadline = Date.now() + 700000;
  let state = {};
  while (Date.now() < deadline) {
    await page.waitForTimeout(8000);
    state = await page.evaluate(() => {
      const t = document.body.innerText;
      const openBtns = [...document.querySelectorAll('button, a')].filter(b => /open in/i.test(b.textContent));
      return { open: openBtns.length, openLabel: openBtns[0]?.textContent?.trim().slice(0, 40), artifact: !!document.querySelector('figure'), done: /verified claims|Sources & provenance|Partial answer/i.test(t) };
    });
    if (state.open > 0 || state.done) break;
  }
  console.log('state:', JSON.stringify(state));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/chat-live-seam2.png' });
  if (state.open > 0) {
    const btn = page.locator('button:has-text("Open in"), a:has-text("Open in")').first();
    await btn.click();
    await page.waitForTimeout(6000);
    const nav = await page.evaluate(() => ({ url: location.search, capVisible: /payroll|cap space|Scenario/i.test(document.body.innerText), lal: /LAL|Lakers/i.test(document.body.innerText) }));
    console.log('after nav:', JSON.stringify(nav));
    await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/seam-navigated.png' });
  }
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
