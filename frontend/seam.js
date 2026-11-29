const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  const ta = await page.$('.composer-dock textarea, textarea');
  if (!ta) { console.log('no composer'); process.exit(1); }
  await ta.fill('What is the Lakers cap situation?');
  await page.keyboard.press('Enter');
  console.log('sent, waiting for artifact');
  const deadline = Date.now() + 300000;
  let state = {};
  while (Date.now() < deadline) {
    await page.waitForTimeout(5000);
    state = await page.evaluate(() => {
      const t = document.body.innerText;
      const openBtns = [...document.querySelectorAll('button, a')].filter(b => /open in/i.test(b.textContent));
      return { open: openBtns.length, openLabel: openBtns[0]?.textContent?.trim().slice(0, 40), artifact: !!document.querySelector('figure'), stopped: /Stopped|halted/i.test(t), err: /could not finish|error occurred/i.test(t), disabled: /no models are configured/i.test(t) };
    });
    if (state.open > 0 || state.stopped || state.err || state.disabled) break;
  }
  console.log('state:', JSON.stringify(state));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/chat-live-seam.png' });
  if (state.open > 0) {
    const btn = page.locator('button:has-text("Open in"), a:has-text("Open in")').first();
    await btn.click();
    await page.waitForTimeout(6000);
    const nav = await page.evaluate(() => ({ url: location.search, capVisible: /payroll|cap space/i.test(document.body.innerText), lal: /LAL|Lakers/i.test(document.body.innerText) }));
    console.log('after nav:', JSON.stringify(nav));
    await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/seam-navigated.png' });
  }
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
