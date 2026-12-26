import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "continuity-seeded";
const DRAFT = "What does that mean for their second apron room";

function seededAnswer(index: number): string {
  const rows = Array.from({ length: 12 }, (_, row) => `Rotation note ${index + 1}.${row + 1}: the lineup data holds up across ${20 + row} games with a +${(index + row) % 7}.${row} net rating swing.`).join("\n\n");
  return `Turn ${index + 1} answer.\n\n${rows}`;
}

function seededRuns() {
  return Array.from({ length: 10 }, (_, index) => ({
    question: `Seeded continuity question ${index + 1} about rotation depth`,
    answer: seededAnswer(index),
    tables: [],
    suggestions: [],
    created_at: new Date(Date.UTC(2026, 11, 2, 10, index)).toISOString(),
  }));
}

async function installSeededBackend(page: Page): Promise<void> {
  const runs = seededRuns();
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: THREAD, title: "Seeded continuity thread", updated: "2026-12-02T10:10:00Z", turns: 20 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : url.pathname === `/api/threads/${THREAD}/runs`
          ? { runs: [...runs].reverse() }
          : { ok: true };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    });
  });
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function navigateSurface(page: Page, width: number, label: string): Promise<void> {
  await openSidebarNav(page, width);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const target = nav.getByRole("button", { name: label, exact: true });
  if (!await target.count()) await nav.getByRole("button", { name: "Tools", exact: true }).click();
  await target.click();
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`chat continuity survives the Ask to Cap round trip ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    await page.goto(`/ask?thread=${THREAD}&fixture=cap`);
    const conversation = page.locator(".conversation");
    await expect(conversation.getByText("Turn 10 answer.")).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);
    const scrollable = await conversation.evaluate(el => el.scrollHeight - el.clientHeight);
    expect(scrollable).toBeGreaterThan(1200);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially(DRAFT, { delay: 5 });
    for (let step = 0; step < 4; step += 1) await page.keyboard.press("Shift+ArrowLeft");
    const selection = await composer.evaluate((el: HTMLTextAreaElement) => ({ start: el.selectionStart, end: el.selectionEnd }));
    expect(selection.end).toBe(DRAFT.length);
    expect(selection.start).toBe(DRAFT.length - 4);

    await page.locator('input[type="file"]').setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,min\nPlayer One,32\nPlayer Two,28\n") });
    await expect(page.getByLabel("Attached context").getByText("rotations.csv")).toBeVisible();

    const target = Math.floor(scrollable / 2);
    await conversation.evaluate((el, top) => el.scrollTo({ top, behavior: "auto" }), target);
    const placed = await conversation.evaluate(el => el.scrollTop);
    expect(Math.abs(placed - target)).toBeLessThanOrEqual(4);
    await navigateSurface(page, entry.width, "Cap");
    await expect(page.getByText("Jayson Tatum")).toBeVisible({ timeout: 15_000 });

    await navigateSurface(page, entry.width, "Ask");
    await expect(page).toHaveURL(new RegExp(`thread=${THREAD}`));
    await expect(conversation.getByText("Turn 10 answer.")).toBeVisible({ timeout: 15_000 });

    await expect(composer).toHaveValue(DRAFT);
    await expect(page.getByLabel("Attached context").getByText("rotations.csv")).toBeVisible();

    await expect(async () => {
      const restored = await conversation.evaluate(el => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
      expect(Math.abs(restored.top - target), `scroll position restored near ${target}, got ${restored.top}`).toBeLessThanOrEqual(60);
    }).toPass({ timeout: 8_000 });

    await expect(async () => {
      const focus = await composer.evaluate((el: HTMLTextAreaElement) => ({ active: document.activeElement === el, start: el.selectionStart, end: el.selectionEnd }));
      expect(focus, "composer keeps keyboard focus and selection").toEqual({ active: true, start: DRAFT.length - 4, end: DRAFT.length });
    }).toPass({ timeout: 8_000 });

    await settle(page, 400);
    await evidenceShot(page, testInfo, "restored-thread");
  });
}
