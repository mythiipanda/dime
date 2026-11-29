const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://localhost:3010/?tab=compare', { waitUntil: 'networkidle', timeout: 40000 });
  await page.fill('input[placeholder*="Search a player"]', 'Jayson Tatum');
  await page.waitForTimeout(1800);
  await page.click("button[role='option']");
  await page.waitForTimeout(800);
  await page.fill('input[placeholder*="Search a player"]', 'Jaylen Brown');
  await page.waitForTimeout(1800);
  await page.click("button[role='option']");
  await page.waitForTimeout(5000);
  const probe = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      hasUnknown: /unknown player/i.test(text),
      hasError: /unavailable|failed|error/i.test(text),
      hasTatum: text.includes('Tatum'),
      hasBrown: text.includes('Brown'),
      hasImpact: text.includes('RAPTOR') || text.includes('impact'),
      hasChart: !!document.querySelector('figure'),
      snippet: text.slice(text.indexOf('Compare players'), text.indexOf('Compare players') + 400).replace(/\n/g, ' | '),
    };
  });
  console.log(JSON.stringify(probe, null, 1));
  await browser.close();
})().catch(e => console.log('ERR', e.message.slice(0, 250)));
