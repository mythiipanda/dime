import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, screenshotsEnabled, settle, test } from "../../support/harness";

const FIRST_TITLE = "How much cap space can the Lakers create without moving Austin Reaves?";
const SECOND_TITLE = "How much cap space can the Celtics create without moving Derrick White?";
const REAVES_TITLE = "How much cap space could the Lakers create without moving Austin Reaves?";
const LEBRON_TITLE = "How much cap space could the Lakers create without moving LeBron James?";

function fixedIso(hour: number, minute: number): string {
  return new Date(2026, 11, 12, hour, minute, 0, 0).toISOString();
}

const THREADS = [
  { id: "thread-lakers-cap", title: FIRST_TITLE, updated: fixedIso(10, 10), turns: 4 },
  { id: "thread-celtics-cap", title: SECOND_TITLE, updated: fixedIso(10, 30), turns: 6 },
  { id: "thread-lakers-reaves", title: REAVES_TITLE, updated: fixedIso(11, 10), turns: 5 },
  { id: "thread-lakers-lebron", title: LEBRON_TITLE, updated: fixedIso(11, 10), turns: 5 },
];

async function installTitlesBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: THREADS }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: fixedIso(10, 0) }] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function openSidebarIfPhone(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function titleMetrics(page: Page, title: string, distinguishingWord: string) {
  const row = page.locator(`button[title="${title}"]`);
  await expect(row).toBeVisible();
  return row.locator(".sidebar-thread-title").evaluate((el, word) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const text = el.firstChild;
    let wordVisible = false;
    let wordComplete = false;
    let wordRects: { left: number; right: number; top: number; bottom: number; width: number }[] = [];
    if (text) {
      const at = text.textContent?.indexOf(word) ?? -1;
      if (at >= 0) {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + word.length);
        wordRects = [...range.getClientRects()].map(rect => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }));
        const probe = document.createElement("span");
        probe.style.position = "absolute";
        probe.style.visibility = "hidden";
        probe.style.whiteSpace = "nowrap";
        probe.style.fontFamily = style.fontFamily;
        probe.style.fontSize = style.fontSize;
        probe.style.fontWeight = style.fontWeight;
        probe.style.letterSpacing = style.letterSpacing;
        probe.textContent = word;
        document.body.appendChild(probe);
        const probeWidth = probe.getBoundingClientRect().width;
        probe.textContent = " ";
        const spaceWidth = probe.getBoundingClientRect().width;
        const partWidths = word.split(/\s+/).filter(Boolean).map(part => {
          probe.textContent = part;
          return probe.getBoundingClientRect().width;
        });
        probe.remove();
        const visibleWidth = wordRects.reduce((sum, rect) => sum + rect.width, 0);
        const expectedWidth = wordRects.length > 1 && partWidths.length === wordRects.length
          ? partWidths.reduce((sum, partWidth) => sum + partWidth, 0)
          : probeWidth - spaceWidth * Math.max(0, wordRects.length - 1);
        wordComplete = wordRects.length > 0 && visibleWidth >= expectedWidth - 2;
        wordVisible = wordComplete && wordRects.every(rect => rect.width > 0
          && rect.left >= box.left - 1
          && rect.right <= box.right + 1
          && rect.top >= box.top - 1
          && rect.bottom <= box.bottom + 1);
        range.detach();
      }
    }
    const date = el.parentElement?.querySelector(".sidebar-thread-date");
    const dateBox = date?.getBoundingClientRect();
    const menu = el.closest(".sidebar-recent-row")?.querySelector(".sidebar-row-menu button");
    const menuBox = menu?.getBoundingClientRect();
    const pin = el.closest(".sidebar-recent-row")?.querySelector(".sidebar-pin-toggle");
    const pinBox = pin?.getBoundingClientRect();
    return {
      height: box.height,
      lineHeight: Number.parseFloat(style.lineHeight),
      clamp: style.webkitLineClamp,
      titleRight: box.right,
      titleBottom: box.bottom,
      titleTop: box.top,
      dateTop: dateBox?.top ?? 0,
      dateLeft: dateBox?.left ?? 0,
      dateRight: dateBox?.right ?? 0,
      dateColor: date ? getComputedStyle(date).color : "",
      titleColor: style.color,
      menuLeft: menuBox?.left ?? 0,
      menuRight: menuBox?.right ?? 0,
      pinLeft: pinBox?.left ?? 0,
      pinRight: pinBox?.right ?? 0,
      text: el.textContent ?? "",
      wordVisible,
      wordComplete,
      wordRects,
    };
  }, distinguishingWord);
}

function expectRowLayout(metrics: Awaited<ReturnType<typeof titleMetrics>>): void {
  expect(metrics.clamp, "titles are limited to two lines").toBe("2");
  expect(metrics.height, `titles do not exceed two lines ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.lineHeight * 2.15);
  expect(metrics.wordVisible, `distinguishing words are visible without hover ${JSON.stringify(metrics)}`).toBe(true);
  if (metrics.dateRight > 0) {
    expect(metrics.dateTop, `timestamp shares the first title line ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.titleTop + 2);
    expect(metrics.dateLeft, `timestamp trails the title inline ${JSON.stringify(metrics)}`).toBeGreaterThan(metrics.titleRight - 1);
  }
  expect(metrics.dateColor === "" || metrics.dateColor !== metrics.titleColor, "timestamp is quieter than the title").toBe(true);
  const firstControlLeft = Math.min(metrics.pinLeft, metrics.menuLeft);
  const controlsOverlap = metrics.pinLeft < metrics.menuRight - 1 && metrics.menuLeft < metrics.pinRight - 1;
  expect(metrics.titleRight, "title stays clear of the control slots").toBeLessThanOrEqual(firstControlLeft + 1);
  expect(metrics.dateRight, "timestamp stays clear of the control slots").toBeLessThanOrEqual(firstControlLeft + 1);
  expect(controlsOverlap, "pin and actions keep separate slots").toBe(false);
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar titles distinguish same-day similar openings ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12, 0, 0));
    await installTitlesBackend(page);
    await page.goto(`/ask?thread=thread-lakers-reaves`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarIfPhone(page, entry.width);
    await settle(page, 400);
    const sidebar = page.locator(".dime-sidebar");
    for (const thread of THREADS) await expect(sidebar.locator(`button[title="${thread.title}"]`)).toBeVisible({ timeout: 15_000 });

    const row = sidebar.locator(".sidebar-recent-row").first();
    const grid = () => sidebar.evaluate(el => {
      const x = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().left;
      const inset = el.querySelector(".sidebar-recents-heading")!;
      const heading = inset.getBoundingClientRect().left + parseFloat(getComputedStyle(inset).paddingLeft);
      return {
        heading,
        brand: x(".sidebar-wordmark"),
        icon: x(".sidebar-fixed-actions button svg"),
        search: x(".sidebar-search svg"),
        titles: [...el.querySelectorAll(".sidebar-thread-title")].map(title => title.getBoundingClientRect().left),
        selectedWidth: el.querySelector(".sidebar-row-thread[aria-current]")!.getBoundingClientRect().width,
        targetWidth: el.querySelector(".sidebar-fixed-actions button")!.getBoundingClientRect().width,
      };
    });
    const before = await grid();
    for (const edge of [before.brand, before.icon, before.search, ...before.titles]) {
      expect(Math.abs(edge - before.heading), "wordmark, icons, headings and thread titles share a left edge").toBeLessThanOrEqual(1);
    }
    expect(Math.abs(before.selectedWidth - before.targetWidth), "active chat spans the full navigation width").toBeLessThanOrEqual(1);
    if (entry.width >= 760) {
      await row.hover();
      expect(await grid(), "showing pin and menu controls never shifts chat titles").toEqual(before);
      await page.mouse.move(500, 10);
    }
    const first = await titleMetrics(page, FIRST_TITLE, "Lakers");
    const second = await titleMetrics(page, SECOND_TITLE, "Celtics");
    const reaves = await titleMetrics(page, REAVES_TITLE, "Austin Reaves");
    const lebron = await titleMetrics(page, LEBRON_TITLE, "LeBron James");
    for (const metrics of [first, second, reaves, lebron]) expectRowLayout(metrics);
    expect(reaves.text, "same-minute Reaves row keeps the shared opening but reveals the player").toContain("…");
    expect(lebron.text, "same-minute LeBron row keeps the shared opening but reveals the player").toContain("…");
    expect(reaves.text).not.toBe(lebron.text);
    for (const title of [REAVES_TITLE, LEBRON_TITLE]) {
      const row = sidebar.locator(`button[title="${title}"]`);
      await expect(row, "full collision title remains the accessible name").toHaveAttribute("aria-label", title);
    }

    await settle(page, 400);
    if (screenshotsEnabled()) await expect(sidebar).toHaveScreenshot(`sidebar-titles-${entry.name}.png`);
    await evidenceShot(page, testInfo, `sidebar-titles-${entry.name}`);
  });
}
