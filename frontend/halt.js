const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=chat', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  const ta = await page.$('.composer-dock textarea, textarea');
  await ta.fill('Compare the top ten MVP candidates in depth with shooting splits, on-off impact, and team context');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(12000);
  const streaming = await page.evaluate(() => {
    const stopBtn = [...document.querySelectorAll('button')].find(b => /stop|halt/i.test(b.textContent) || /stop|halt/i.test(b.getAttribute('aria-label') || ''));
    return { stopFound: !!stopBtn, stopLabel: stopBtn ? (stopBtn.textContent || stopBtn.getAttribute('aria-label')).trim().slice(0, 30) : null };
  });
  console.log('streaming state:', JSON.stringify(streaming));
  if (streaming.stopFound) {
    await page.evaluate(() => {
      const stopBtn = [...document.querySelectorAll('button')].find(b => /stop|halt/i.test(b.textContent) || /stop|halt/i.test(b.getAttribute('aria-label') || ''));
      stopBtn.click();
    });
    await page.waitForTimeout(6000);
    const after = await page.evaluate(() => {
      const t = document.body.innerText;
      return { stoppedMarker: /Stopped|halted|partial/i.test(t), snippet: (t.match(/.{0,40}(Stopped|halted|partial).{0,100}/i) || [null])[0]?.replace(/\n/g, ' | ').slice(0, 160) };
    });
    console.log('after stop:', JSON.stringify(after));
    await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/chat-halted.png' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const persisted = await page.evaluate(() => {
      const t = document.body.innerText;
      return { stoppedAfterReload: /Stopped|halted|partial/i.test(t) };
    });
    console.log('after reload:', JSON.stringify(persisted));
    await page.screenshot({ path: '/home/ubuntu/artifacts/verify/round3/chat-halted-reload.png' });
  }
  await browser.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message.slice(0, 200)); process.exit(1); });
