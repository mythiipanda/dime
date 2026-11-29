const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  const picked = await page.evaluate(() => {
    const sel = document.querySelector('select');
    if (!sel) return 'no-select';
    const opts = [...sel.options].map(o => o.value);
    const g = opts.find(v => /ultra-550b/i.test(v)) || opts.find(v => /ultra/i.test(v));
    if (g) { sel.value = g; sel.dispatchEvent(new Event('change', { bubbles: true })); return g; }
    return 'no-gemini:' + opts.slice(0,3).join(',');
  });
  console.log('model:', picked);
  const ta = await page.$('.composer-dock textarea, textarea');
  await ta.fill('Show me the Lakers team card with their cap situation');
  await page.keyboard.press('Enter');
  console.log('sent');
  const deadline = Date.now() + 600000;
  let state = {};
  while (Date.now() < deadline) {
    await page.waitForTimeout(8000);
    state = await page.evaluate(() => {
      const t = document.body.innerText;
      const btns = [...document.querySelectorAll('[aria-label^="Open in"], [title^="Open in"]')];
      return {
        openBtns: btns.length,
        openLabel: btns[0]?.getAttribute('aria-label') || btns[0]?.getAttribute('title') || '',
        figures: document.querySelectorAll('figure').length,
        done: /verified claims|Sources|Partial answer|halted|Stopped/i.test(t),
        err: /could not finish|error occurred|timed out/i.test(t).toString(),
      };
    });
    if (state.openBtns > 0 || (state.done && state.figures > 0)) break;
    if (state.err === 'true' && state.done) break;
  }
  console.log('state:', JSON.stringify(state));
  await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/ultra-result.png' });
  if (state.openBtns > 0) {
    await page.locator('[aria-label^="Open in"], [title^="Open in"]').first().click();
    await page.waitForTimeout(6000);
    const nav = await page.evaluate(() => ({
      url: location.search,
      capVisible: /payroll|cap space|scenario/i.test(document.body.innerText),
      lal: /LAL|Lakers/i.test(document.body.innerText),
    }));
    console.log('after nav:', JSON.stringify(nav));
    await page.screenshot({ path: '/home/ubuntu/artifacts/verify/seam-gemini/ultra-navigated.png' });
  }
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
