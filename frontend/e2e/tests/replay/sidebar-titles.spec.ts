import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, screenshotsEnabled, settle, test } from "../../support/harness";

const FIRST_TITLE = "How much cap space can the Lakers create without moving Austin Reaves?";
const SECOND_TITLE = "How much cap space can the Celtics create without moving Derrick White?";

function fixedIso(hour: number, minute: number): string {
  return new Date(2026, 11, 12, hour, minute, 0, 0).toISOString();
}

const THREADS = [
  { id: "thread-lakers-cap", title: FIRST_TITLE, updated: fixedIso(10, 10), turns: 4 },
  { id: "thread-celtics-cap", title: SECOND_TITLE, updated: fixedIso(10, 30), turns: 6 },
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
    let wordBox: { top: number; bottom: number; width: number } | null = null;
    if (text) {
      const at = text.textContent?.indexOf(word) ?? -1;
      if (at >= 0) {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + word.length);
        const rect = range.getClientRects()[0];
        if (rect) {
          wordBox = { top: rect.top, bottom: rect.bottom, width: rect.width };
          wordVisible = rect.width > 0 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
        }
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
      dateTop: dateBox?.top ?? 0,
      dateRight: dateBox?.right ?? 0,
      dateColor: date ? getComputedStyle(date).color : "",
      titleColor: style.color,
      menuLeft: menuBox?.left ?? 0,
      menuRight: menuBox?.right ?? 0,
      pinLeft: pinBox?.left ?? 0,
      pinRight: pinBox?.right ?? 0,
      wordVisible,
      wordBox,
    };
  }, distinguishingWord);
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar titles distinguish same-day similar openings ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12, 0, 0));
    await installTitlesBackend(page);
    await page.goto(`/?tab=chat&thread=thread-lakers-cap`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarIfPhone(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    await expect(sidebar.locator(`button[title="${FIRST_TITLE}"]`)).toBeVisible({ timeout: 15_000 });
    await expect(sidebar.locator(`button[title="${SECOND_TITLE}"]`)).toBeVisible();

    const first = await titleMetrics(page, FIRST_TITLE, "Lakers");
    const second = await titleMetrics(page, SECOND_TITLE, "Celtics");
    for (const metrics of [first, second]) {
      expect(metrics.clamp, "titles are limited to two lines").toBe("2");
      expect(metrics.height, `long titles use two lines ${JSON.stringify(metrics)}`).toBeGreaterThan(metrics.lineHeight * 1.5);
      expect(metrics.height, `long titles do not exceed two lines ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.lineHeight * 2.15);
      expect(metrics.wordVisible, `distinguishing team name is visible without hover ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.dateTop, "timestamp reads after the title").toBeGreaterThanOrEqual(metrics.titleBottom - 1);
      expect(metrics.dateColor, "timestamp is quieter than the title").not.toBe(metrics.titleColor);
      const firstControlLeft = Math.min(metrics.pinLeft, metrics.menuLeft);
      const controlsOverlap = metrics.pinLeft < metrics.menuRight - 1 && metrics.menuLeft < metrics.pinRight - 1;
      expect(metrics.titleRight, "title stays clear of the control slots").toBeLessThanOrEqual(firstControlLeft + 1);
      expect(metrics.dateRight, "timestamp stays clear of the control slots").toBeLessThanOrEqual(firstControlLeft + 1);
      expect(controlsOverlap, "pin and actions keep separate slots").toBe(false);
    }

    await settle(page, 400);
    if (screenshotsEnabled()) await expect(sidebar).toHaveScreenshot(`sidebar-titles-${entry.name}.png`);
    await evidenceShot(page, testInfo, `sidebar-titles-${entry.name}`);
  });
}
