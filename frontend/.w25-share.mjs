import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:3128/ask?thread=4c946921-9cb2-4e02-9ea1-d6db92b610b9', { waitUntil: 'networkidle', timeout: 20000 });
await page.waitForTimeout(8000);
const md = await page.evaluate(() => document.querySelectorAll('.answer-markdown').length);
console.log('thread-restore-md-count:', md);
const shareButtons = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button[aria-label*="share" i], button[aria-label*="pin" i], a[aria-label*="share" i]')];
  return btns.map(b => b.getAttribute('aria-label'));
});
console.log('share/pin buttons:', JSON.stringify(shareButtons));
await browser.close();
