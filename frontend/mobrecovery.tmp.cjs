const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3128/');
  await page.evaluate(() => localStorage.setItem('dime_client', 'anon:e67dd579-77e1-442c-a600-3f6454314778'));
  await page.goto('http://localhost:3128/?tab=chat');
  await page.waitForTimeout(3000);
  const box = page.locator('textarea').first();
  await box.fill('Who leads the league in scoring?');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(6000);
  // drop the stream: kill the cors proxy
  const { execSync } = require('child_process');
  try { execSync("pkill -f cors-proxy.mjs"); } catch {}
  console.log('proxy killed at t+6s');
  await page.waitForTimeout(9000);
  // restart proxy so polling can recover
  try { execSync('nohup node /tmp/cors-proxy.mjs >> /tmp/corsproxy.log 2>&1 &'); } catch {}
  const state = await page.evaluate(() => {
    const txt = document.body.innerText;
    return {
      inflight: /still running/i.test(txt),
      connErr: /check your connection|couldn’t reach|couldn't reach/i.test(txt),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  console.log('mobile mid-run state:', JSON.stringify(state));
  await page.screenshot({ path: '/tmp/mobile-inflight.png' });
  console.log('THREAD_URL:', page.url());
  await browser.close();
})();
