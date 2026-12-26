import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "search-hit-thread";
const OTHER_THREAD = "other-long-thread";
const QUERY = "second apron";
const EXCERPT_PREFIX = "…rotation math stays constrained through the final cap note, where Boston cannot aggregate salaries once over the ";
const EXCERPT_SUFFIX = " threshold in any trade…";
const EXCERPT = `${EXCERPT_PREFIX}${QUERY}${EXCERPT_SUFFIX}`;
const EXCERPT_START = EXCERPT_PREFIX.length;
const EXCERPT_END = EXCERPT_START + QUERY.length;

function seededAnswer(index: number, includeMatch: boolean): string {
  if (index === 2 && includeMatch) {
    const rows = Array.from({ length: 10 }, (_, row) => `Cap setup ${row + 1}: the rotation math stays narrow across ${18 + row} games, with salary matching and hard-cap timing constraining every realistic construction.`).join("\n\n");
    return `Turn 3 answer.\n\n${rows}\n\nFinal cap note: Boston cannot aggregate salaries once over the second apron threshold in any trade, and the hard cap triggered by the first apron rules shapes the rest of the rotation math for the remainder of the season.`;
  }
  const rows = Array.from({ length: 14 }, (_, row) => `Rotation note ${index + 1}.${row + 1}: the lineup data holds up across ${20 + row} games with a +${(index + row) % 7}.${row} net rating swing.`).join("\n\n");
  return `Turn ${index + 1} answer.\n\n${rows}`;
}

function seededRuns(includeMatch: boolean) {
  return Array.from({ length: 20 }, (_, index) => ({
    question: `Seeded search question ${index + 1} about rotation depth`,
    answer: seededAnswer(index, includeMatch),
    tables: [],
    suggestions: [],
    created_at: new Date(Date.UTC(2026, 11, 2, 10, index)).toISOString(),
  }));
}

function matchMetadata() {
  return {
    excerpt: EXCERPT,
    excerpt_start: EXCERPT_START,
    excerpt_end: EXCERPT_END,
    turn: 3,
    role: "ai",
    occurrence: 0,
    offset: 620,
  };
}

async function installSeededBackend(page: Page): Promise<void> {
  const runs = seededRuns(true);
  const otherRuns = seededRuns(false);
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads" && url.searchParams.get("query")
      ? { threads: [{ id: THREAD, title: "Deep cap and rotation thread", updated: "2026-12-02T10:20:00Z", turns: 40, match: matchMetadata() }] }
      : url.pathname === "/api/threads"
        ? { threads: [
            { id: THREAD, title: "Deep cap and rotation thread", updated: "2026-12-02T10:20:00Z", turns: 40 },
            { id: OTHER_THREAD, title: "Other long rotation thread", updated: "2026-12-02T10:19:00Z", turns: 40 },
          ] }
        : url.pathname === "/api/models"
          ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
          : url.pathname === `/api/threads/${THREAD}/runs`
            ? { runs: [...runs].reverse() }
            : url.pathname === `/api/threads/${OTHER_THREAD}/runs`
              ? { runs: [...otherRuns].reverse() }
              : { ok: true };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    });
  });
}

async function seedContinuityAtBottom(page: Page): Promise<void> {
  await page.addInitScript(threads => {
    for (const thread of threads) window.localStorage.setItem(`dime.chat-continuity:${thread}`, JSON.stringify({ scrollTop: 99999, following: false }));
  }, [THREAD, OTHER_THREAD]);
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function visibleInConversation(page: Page, locator: ReturnType<Page["locator"]>): Promise<boolean> {
  return locator.evaluate((node) => {
    const conversation = node.closest(".conversation");
    if (!conversation) return false;
    const box = node.getBoundingClientRect();
    const view = conversation.getBoundingClientRect();
    return box.bottom > view.top + 4 && box.top < view.bottom - 4;
  }).catch(() => false);
}

async function expectExcerptMatchFits(page: Page): Promise<void> {
  const excerpt = page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first();
  await expect(excerpt).toBeVisible({ timeout: 10_000 });
  const mark = excerpt.locator("mark.sidebar-hit-mark", { hasText: QUERY });
  await expect(mark).toBeVisible();
  const fits = await mark.evaluate((node) => {
    const row = node.closest(".sidebar-hit-excerpt");
    if (!row) return false;
    const markBox = node.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    return markBox.left >= rowBox.left - 1 && markBox.right <= rowBox.right + 1;
  });
  expect(fits, "the emphasized matched phrase fits inside the clipped excerpt row").toBe(true);
}

async function expectAnswerPassageHighlighted(page: Page): Promise<void> {
  const conversation = page.locator(".conversation");
  const hit = page.locator(".search-jump-hit").first();
  const exact = page.locator(".search-jump-match", { hasText: QUERY }).first();
  await expect(async () => {
    await expect(hit).toBeVisible();
    await expect(exact).toBeVisible();
    expect(await hit.evaluate(node => !!node.closest(".assistant-turn")), "the highlighted passage belongs to the answer").toBe(true);
    expect(await page.locator(".search-jump-hit.user-turn, .search-jump-hit .user-turn").count(), "the user question bubble is not outlined").toBe(0);
    expect(await visibleInConversation(page, hit), "the matched answer passage is inside the conversation viewport").toBe(true);
    expect(await visibleInConversation(page, exact), "the exact matched phrase is inside the conversation viewport").toBe(true);
    const turnOne = conversation.getByText("Seeded search question 1 about rotation depth", { exact: true });
    expect(await visibleInConversation(page, turnOne), "the view truly jumped rather than never restoring at all").toBe(false);
    const bottomed = await conversation.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
    expect(bottomed, "scroll did not restore to the saved bottom position").toBeGreaterThan(200);
  }).toPass({ timeout: 10_000 });
}

async function typeSearch(page: Page, width: number): Promise<void> {
  await openSidebarNav(page, width);
  const input = page.getByRole("textbox", { name: "Search chats" });
  await input.click();
  await expect(input).toBeEditable({ timeout: 15_000 });
  await input.pressSequentially(QUERY, { delay: 10 });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`search excerpt jump lands on the matching answer passage despite saved scroll ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    await seedContinuityAtBottom(page);
    await page.goto("/ask");
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await typeSearch(page, entry.width);
    await expectExcerptMatchFits(page);
    await settle(page, 300);
    await evidenceShot(page, testInfo, "results-with-excerpt");

    await page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first().click();
    if (entry.width < 760) await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`thread=${THREAD}`));
    await expectAnswerPassageHighlighted(page);
    await evidenceShot(page, testInfo, "jumped-to-answer-passage");

    await page.goBack();
    await openSidebarNav(page, entry.width);
    const input = page.getByRole("textbox", { name: "Search chats" });
    await expect(input).toHaveValue(QUERY, { timeout: 8_000 });
    await expect(page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first()).toBeVisible({ timeout: 10_000 });
    await settle(page, 300);
    await evidenceShot(page, testInfo, "back-restores-search");
  });

  test(`search jump applies when the hit thread is already open ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    await seedContinuityAtBottom(page);
    await page.goto(`/ask?thread=${THREAD}`);
    const conversation = page.locator(".conversation");
    await expect(conversation.getByText("Turn 20 answer.")).toBeVisible({ timeout: 15_000 });
    await expect(conversation.locator("[data-markdown-fallback]")).toHaveCount(0);
    await expect(async () => {
      const fromBottom = await conversation.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
      expect(fromBottom, "saved scroll restores near the bottom first").toBeLessThanOrEqual(80);
    }).toPass({ timeout: 8_000 });

    await typeSearch(page, entry.width);
    await expectExcerptMatchFits(page);
    await page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first().click();
    if (entry.width < 760) await page.keyboard.press("Escape");
    await expectAnswerPassageHighlighted(page);
    await evidenceShot(page, testInfo, "same-thread-answer-jump");
  });

  test(`thread-scoped jump survives fast back from another long chat ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    await seedContinuityAtBottom(page);
    await page.goto(`/ask?thread=${OTHER_THREAD}`);
    const conversation = page.locator(".conversation");
    await expect(conversation.getByText("Turn 20 answer.")).toBeVisible({ timeout: 15_000 });

    await typeSearch(page, entry.width);
    await expectExcerptMatchFits(page);
    await page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first().click();
    await page.goBack();
    await openSidebarNav(page, entry.width);
    const input = page.getByRole("textbox", { name: "Search chats" });
    await expect(input).toHaveValue(QUERY, { timeout: 8_000 });
    await expect(page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first()).toBeVisible({ timeout: 10_000 });

    await page.locator(".sidebar-hit-excerpt", { hasText: QUERY }).first().click();
    if (entry.width < 760) await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`thread=${THREAD}`));
    await expectAnswerPassageHighlighted(page);
    await evidenceShot(page, testInfo, "thread-scoped-jump-after-fast-back");
  });
}
