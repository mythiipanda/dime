import { test, expect, installTheme, settle } from "../../support/harness";
import type { Page } from "playwright/test";

const filler = "The rotation leaned on the top eight through this stretch, with the bench mob holding serve in second quarters. ";
const longAnswer = Array.from({ length: 12 }, () => filler).join("\n\n");
const RUNS = [
  { question: "How did Boston close the season in 2024-25?", answer: "## Boston close\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:00:00Z" },
  { question: "Which lineups drove Miami's halfcourt defense?", answer: "## Miami defense\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:05:00Z" },
];

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: "vis-thread", title: "Visibility", updated: "2026-12-12T10:10:00Z", turns: 2 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : url.pathname === "/api/threads/vis-thread/runs"
          ? { runs: RUNS }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

for (const entry of [
  { name: "390", width: 390, height: 844 },
  { name: "1440", width: 1440, height: 900 },
]) {
  test(`the latest answer stays visible while the composer grows ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    await page.goto("/?tab=chat&thread=vis-thread");
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(RUNS[1].question).first()).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);

    const transcript = page.locator(".conversation");
    const distanceFromBottom = async () => transcript.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
    await transcript.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settle(page, 300);
    const before = await distanceFromBottom();
    expect(before, "starts pinned to the latest answer").toBeLessThanOrEqual(4);

    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of a long draft`).join("\n");
    await composer.click();
    await composer.fill(lines);
    await expect(composer).toHaveValue(lines);
    await settle(page, 500);

    const after = await distanceFromBottom();
    expect(after, "the latest answer stays pinned while writing").toBeLessThanOrEqual(6);
    const endVisible = await page.evaluate(() => {
      const el = document.querySelector(".conversation");
      if (!el) return false;
      const last = el.lastElementChild;
      if (!last) return false;
      const scroller = el.getBoundingClientRect();
      const rect = last.getBoundingClientRect();
      return rect.bottom <= scroller.bottom + 4;
    });
    expect(endVisible, "the end of the latest answer is still inside the viewport").toBe(true);
  });

  test(`a scrolled-up reading position is undisturbed by composer growth ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    await page.goto("/?tab=chat&thread=vis-thread");
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(RUNS[1].question).first()).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);

    const transcript = page.locator(".conversation");
    await transcript.evaluate(el => { el.scrollTop = 120; });
    await page.mouse.move(entry.width / 2, entry.height / 2);
    await page.mouse.wheel(0, -300);
    await settle(page, 400);
    const topBefore = await transcript.evaluate(() => {
      const el = document.querySelector(".conversation");
      if (!el) return null;
      for (const child of Array.from(el.children)) {
        const rect = child.getBoundingClientRect();
        if (rect.bottom > el.getBoundingClientRect().top + 40) return rect.top;
      }
      return null;
    });

    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of a long draft`).join("\n");
    await composer.click();
    await composer.fill(lines);
    await settle(page, 500);
    const topAfter = await transcript.evaluate(() => {
      const el = document.querySelector(".conversation");
      if (!el) return null;
      for (const child of Array.from(el.children)) {
        const rect = child.getBoundingClientRect();
        if (rect.bottom > el.getBoundingClientRect().top + 40) return rect.top;
      }
      return null;
    });
    expect(topBefore).not.toBeNull();
    expect(Math.abs((topAfter ?? 0) - (topBefore ?? 0)), "the reading position never shifts while writing scrolled-up").toBeLessThanOrEqual(3);
  });
}
