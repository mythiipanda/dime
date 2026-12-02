import { chromium, devices } from "playwright";

const BASE = process.env.RC_BASE_URL || "http://localhost:3127";
const ROUTES = ["/", "/ask", "/trades", "/cap?team=BOS", "/draft", "/scout", "/compare", "/boards", "/notebooks"];
const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440" },
  { width: 320, height: 700, label: "320" },
];
const MODES = ["light", "dark"];

const failures = [];
let checks = 0;

async function auditPage(page, route, mode, vp) {
  const errors = [];
  page.on("pageerror", e => errors.push(`pageerror: ${String(e).slice(0, 90)}`));
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 90)}`); });
  await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 30000 }).catch(e => errors.push(`nav: ${String(e).slice(0, 60)}`));
  await page.waitForTimeout(1600);
  const probe = await page.evaluate((width) => {
    const overflow = document.documentElement.scrollWidth > width + 1;
    const interactive = [...document.querySelectorAll("main button, main a")].filter(el => el.offsetParent);
    const heights = interactive.map(el => Math.round(el.getBoundingClientRect().height)).filter(h => h > 0);
    const under44 = heights.filter(h => h < 44).length;
    return { overflow, interactiveCount: interactive.length, under44, renders: !!document.querySelector("main")?.textContent.trim() };
  }, vp.width).catch(() => ({ overflow: true, interactiveCount: 0, under44: 0, renders: false }));
  checks++;
  const tag = `${route} ${vp.label} ${mode}`;
  if (errors.length) failures.push(`${tag}: ${errors.length} errors — ${errors[0]}`);
  if (probe.overflow) failures.push(`${tag}: horizontal overflow`);
  if (!probe.renders) failures.push(`${tag}: main did not render`);
  if (vp.width <= 400 && probe.under44 > 0) failures.push(`${tag}: ${probe.under44} tap targets under 44px`);

  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body);
  if (!focused) failures.push(`${tag}: keyboard tab does not focus anything`);
  return errors.length === 0 && !probe.overflow && probe.renders;
}


async function auditHydration() {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/ask`, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const btn = page.getByRole("button", { name: /new conversation|new chat/i }).first();
  if (await btn.count()) await btn.click().catch(() => {});
  const ok = await page.waitForSelector("textarea", { timeout: 10000 }).then(() => true).catch(() => false);
  checks++;
  if (!ok) failures.push("hydration: composer never mounts on /ask — shell SSRs but does not hydrate");
  await ctx.close();
}

const browser = await chromium.launch();
console.log(`rc-smoke-matrix: ${ROUTES.length} routes x ${VIEWPORTS.length} viewports x ${MODES.length} modes against ${BASE}`);
for (const vp of VIEWPORTS) {
  for (const mode of MODES) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      ...(vp.width <= 400 ? { ...devices["iPhone 13"], viewport: { width: vp.width, height: vp.height }, hasTouch: true } : {}),
    });
    const page = await ctx.newPage();
    await page.addInitScript(m => localStorage.setItem("bui-theme", m), mode);
    for (const route of ROUTES) {
      await auditPage(page, route, mode, vp);
    }
    await ctx.close();
  }
}
await auditHydration();
await browser.close();
console.log(`checks: ${checks} route-combos, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
