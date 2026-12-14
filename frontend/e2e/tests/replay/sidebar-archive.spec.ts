import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREADS = [
  { id: "thread-pinned", title: "Boston second apron constraints", updated: "2026-12-12T10:10:00Z", turns: 4 },
  { id: "thread-plain", title: "Lakers closing rotation", updated: "2026-12-10T10:10:00Z", turns: 6 },
];
const PHRASE = "stealth taxation";
const BODIES: Record<string, string> = {
  "thread-pinned": `padding context before the hit boston sits over the second apron with ${PHRASE} exposure and more trailing context after the hit`,
  "thread-plain": "reaves closes next to lebron and luka in small lineups",
};
const ANSWER = "Boston carries stealth taxation exposure across the next two seasons.";

async function installArchiveBackend(page: Page): Promise<void> {
  const state = { archived: new Set<string>() };
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const archiveMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/archive$/);
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    let status = 200;
    let body: unknown = { ok: true };
    if (method === "PATCH" && archiveMatch) {
      const id = archiveMatch[1];
      const payload = JSON.parse(route.request().postData() ?? "{}") as { archived?: boolean };
      if (!THREADS.some(row => row.id === id)) {
        status = 404;
        body = { ok: false, error: "thread not found" };
      } else {
        if (payload.archived) state.archived.add(id);
        else state.archived.delete(id);
        body = { ok: true, archived: !!payload.archived, archived_at: "2026-12-12T12:00:00Z" };
      }
    } else if (url.pathname === "/api/threads") {
      const scope = url.searchParams.get("archived") ?? "exclude";
      const phrase = (url.searchParams.get("query") ?? "").trim().toLowerCase();
      let rows = THREADS.filter(row => scope === "all" || (scope === "only" ? state.archived.has(row.id) : !state.archived.has(row.id)));
      if (phrase) rows = rows.filter(row => row.title.toLowerCase().includes(phrase) || (BODIES[row.id] ?? "").toLowerCase().includes(phrase));
      body = {
        threads: rows.map(row => {
          const text = BODIES[row.id] ?? "";
          const at = text.toLowerCase().indexOf(phrase);
          const hit = phrase && at >= 0;
          const windowStart = Math.max(0, at - 20);
          const windowEnd = Math.min(text.length, at + phrase.length + 30);
          const excerpt = `${windowStart > 0 ? "…" : ""}${text.slice(windowStart, windowEnd)}${windowEnd < text.length ? "…" : ""}`;
          const excerptStart = at - windowStart + (windowStart > 0 ? 1 : 0);
          return {
            ...row,
            preview: ANSWER,
            ...(state.archived.has(row.id) ? { archived: true, archived_at: "2026-12-12T12:00:00Z" } : {}),
            ...(hit ? { match: { excerpt, excerpt_start: excerptStart, excerpt_end: excerptStart + phrase.length, turn: 1, role: "ai", occurrence: 0, offset: at } } : {}),
          };
        }),
      };
    } else if (url.pathname === "/api/models") {
      body = { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } };
    } else if (url.pathname === "/api/projects") {
      body = { projects: [] };
    } else if (runsMatch) {
      body = { runs: [{ question: "seeded question", answer: ANSWER, tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] };
    } else if (url.pathname.startsWith("/api/objects")) {
      body = { objects: [] };
    }
    await route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function seedPin(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("dime_client", "anon:e2e-archive");
    window.localStorage.setItem("dime_pinned_threads_anon:e2e-archive", JSON.stringify(["thread-pinned"]));
  });
}

async function openSidebarIfPhone(page: Page, width: number): Promise<void> {
  if (width >= 760) return;
  if (await page.locator(".dime-sidebar.is-mobile-open").count()) return;
  await page.getByRole("button", { name: "Open navigation" }).click();
}

async function archiveOpenChatViaUi(page: Page, width: number): Promise<void> {
  await openSidebarIfPhone(page, width);
  const sidebar = page.locator(".dime-sidebar");
  const row = sidebar.locator(".sidebar-recent-row", { has: page.locator('button[title="Boston second apron constraints"]') });
  await row.hover();
  await row.getByRole("button", { name: "Actions for Boston second apron constraints" }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
}

async function expectHighlightFitsClipBounds(page: Page): Promise<void> {
  const mark = page.locator("mark:visible").first();
  await expect(mark).toBeVisible({ timeout: 5_000 });
  await expect(mark).toHaveText(PHRASE);
  const fit = await mark.evaluate(el => {
    const markRect = el.getBoundingClientRect();
    const clip = el.closest(".truncate") ?? el.parentElement;
    const clipRect = clip ? clip.getBoundingClientRect() : markRect;
    return { markLeft: markRect.left, markRight: markRect.right, clipLeft: clipRect.left, clipRight: clipRect.right, markWidth: markRect.width };
  });
  expect(fit.markWidth, "highlighted phrase is not zero-width").toBeGreaterThan(4);
  expect(fit.markLeft, `entire highlighted phrase fits inside its clip bounds ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.clipLeft - 1);
  expect(fit.markRight, `entire highlighted phrase fits inside its clip bounds ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.clipRight + 1);
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`archiving the open pinned chat keeps it open and undo restores it ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await seedPin(page);
    await installArchiveBackend(page);
    await page.goto(`/?tab=chat&thread=thread-pinned`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(ANSWER).first(), "the open chat renders its answer").toBeVisible({ timeout: 10_000 });

    await archiveOpenChatViaUi(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    await expect(sidebar.locator('button[title="Boston second apron constraints"]'), "archived chat leaves the rail").toHaveCount(0);
    await expect(page, "the open chat is never yanked").toHaveURL(/thread=thread-pinned/);
    await expect(page.getByText(ANSWER).first(), "the open chat answer stays visible after archiving").toBeVisible();
    await evidenceShot(page, testInfo, "open-chat-archived");

    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    const undoBox = await undo.boundingBox();
    expect(undoBox?.height ?? 0, "undo touch target height").toBeGreaterThanOrEqual(44);
    await undo.click();
    await openSidebarIfPhone(page, entry.width);
    await expect(sidebar.getByRole("region", { name: "Pinned conversations" }).locator('button[title="Boston second apron constraints"]'), "undo restores the pinned row").toBeVisible();
    await evidenceShot(page, testInfo, "undo-restored");
  });

  test(`archive reload search body text in archived and restore ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await seedPin(page);
    await installArchiveBackend(page);
    await page.goto(`/?tab=chat&thread=thread-pinned`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(ANSWER).first()).toBeVisible({ timeout: 10_000 });

    await archiveOpenChatViaUi(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    await expect(sidebar.locator('button[title="Boston second apron constraints"]')).toHaveCount(0);
    await expect(page.getByText(ANSWER).first(), "answer survives archiving the open chat").toBeVisible();

    await page.reload();
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarIfPhone(page, entry.width);
    await expect(sidebar.locator('button[title="Boston second apron constraints"]'), "archived chat stays hidden after reload").toHaveCount(0);
    await expect(sidebar.locator('button[title="Lakers closing rotation"]'), "other chats keep their recency rows").toBeVisible();

    await page.goto(`/?tab=briefs`);
    await page.getByRole("radio", { name: "Archived" }).click();
    await expect(page.getByText("Boston second apron constraints")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Grid view" }), "grid toggle hidden in archived view").toHaveCount(0);
    await expect(page.getByRole("button", { name: "List view" }), "list toggle hidden in archived view").toHaveCount(0);

    const search = page.getByRole("searchbox", { name: "Search library" });
    await search.fill(PHRASE);
    await expectHighlightFitsClipBounds(page);
    await evidenceShot(page, testInfo, "archived-search");

    await search.fill("no such body text anywhere");
    await expect(page.getByText("No matching archived conversations")).toBeVisible({ timeout: 5_000 });
    await search.fill("");
    await expect(page.getByText("Boston second apron constraints")).toBeVisible({ timeout: 5_000 });

    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByText("No archived conversations")).toBeVisible({ timeout: 5_000 });
    await evidenceShot(page, testInfo, "archived-restored");

    await page.goto(`/?tab=chat&thread=thread-pinned`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarIfPhone(page, entry.width);
    const pinnedRegion = sidebar.getByRole("region", { name: "Pinned conversations" });
    await expect(pinnedRegion.locator('button[title="Boston second apron constraints"]'), "restore returns the title and pin").toBeVisible({ timeout: 10_000 });
    const recentsRegion = sidebar.getByRole("region", { name: "Recent conversations" });
    await expect(recentsRegion.locator('button[title="Lakers closing rotation"]'), "restore preserves the original recency order").toBeVisible();
    await expect(recentsRegion.locator('button[title="Boston second apron constraints"]'), "restored pinned chat does not duplicate into recents").toHaveCount(0);
    await evidenceShot(page, testInfo, "restore-pin-intact");
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`archiving from an active sidebar search refreshes results in place ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await seedPin(page);
    await installArchiveBackend(page);
    await page.goto(`/?tab=chat&thread=thread-pinned`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarIfPhone(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    const searchInput = sidebar.getByRole("textbox", { name: "Search chats" });
    await searchInput.fill(PHRASE);
    const results = sidebar.getByRole("region", { name: "Recent conversations" });
    const hit = results.locator('button[title="Boston second apron constraints"]');
    await expect(hit, "body search finds the pinned chat").toBeVisible({ timeout: 10_000 });

    const row = sidebar.locator(".sidebar-recent-row", { has: page.locator('button[title="Boston second apron constraints"]') });
    await row.hover();
    await row.getByRole("button", { name: "Actions for Boston second apron constraints" }).click();
    await page.getByRole("button", { name: "Archive", exact: true }).click();

    await expect(hit, "archived row drops out of the active search").toHaveCount(0, { timeout: 10_000 });
    await expect(searchInput, "the query stays in the input").toHaveValue(PHRASE);

    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(results.locator('button[title="Boston second apron constraints"]'), "undo returns the row to the active search").toBeVisible({ timeout: 10_000 });
    await expect(searchInput).toHaveValue(PHRASE);
  });
}
