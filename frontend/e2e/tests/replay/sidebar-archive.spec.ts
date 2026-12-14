import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREADS = [
  { id: "thread-pinned", title: "Boston second apron constraints", updated: "2026-12-12T10:10:00Z", turns: 4 },
  { id: "thread-plain", title: "Lakers closing rotation", updated: "2026-12-10T10:10:00Z", turns: 6 },
];
const BODIES: Record<string, string> = {
  "thread-pinned": "boston sits over the second apron with stealth taxation exposure",
  "thread-plain": "reaves closes next to lebron and luka in small lineups",
};

async function installArchiveBackend(page: Page): Promise<void> {
  const state = { archived: new Set<string>() };
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const archiveMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/archive$/);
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
        threads: rows.map(row => ({
          ...row,
          ...(state.archived.has(row.id) ? { archived: true, archived_at: "2026-12-12T12:00:00Z" } : {}),
          ...(phrase && (BODIES[row.id] ?? "").toLowerCase().includes(phrase)
            ? { match: { excerpt: `…${BODIES[row.id]}…`, excerpt_start: 1 + BODIES[row.id].toLowerCase().indexOf(phrase), excerpt_end: 1 + BODIES[row.id].toLowerCase().indexOf(phrase) + phrase.length, turn: 1, role: "human" } }
            : {}),
        })),
      };
    } else if (url.pathname === "/api/models") {
      body = { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } };
    } else if (url.pathname === "/api/projects") {
      body = { projects: [] };
    } else if (url.pathname.match(/^\/api\/threads\/[^/]+\/runs$/)) {
      body = { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] };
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

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`archive hides a pinned chat from the rail and undo restores it ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await seedPin(page);
    await installArchiveBackend(page);
    await page.goto(`/?tab=chat&thread=thread-plain`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    if (entry.width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
    const sidebar = page.locator(".dime-sidebar");
    const pinnedRegion = sidebar.getByRole("region", { name: "Pinned conversations" });
    await expect(pinnedRegion.locator('button[title="Boston second apron constraints"]')).toBeVisible();

    const row = sidebar.locator(".sidebar-recent-row", { has: page.locator('button[title="Boston second apron constraints"]') });
    await row.hover();
    await row.getByRole("button", { name: "Actions for Boston second apron constraints" }).click();
    await page.getByRole("button", { name: "Archive", exact: true }).click();

    await expect(pinnedRegion).toHaveCount(0);
    await expect(sidebar.locator('button[title="Boston second apron constraints"]')).toHaveCount(0);
    await expect(page, "the open chat is never yanked").toHaveURL(/thread=thread-plain/);
    await evidenceShot(page, testInfo, "archived-hidden");

    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(sidebar.getByRole("region", { name: "Pinned conversations" }).locator('button[title="Boston second apron constraints"]')).toBeVisible();
    await evidenceShot(page, testInfo, "undo-restored");
  });

  test(`archived library view searches body text and restores ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await seedPin(page);
    await installArchiveBackend(page);
    await page.goto(`/?tab=chat&thread=thread-plain`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });

    await page.evaluate(async () => {
      await fetch(`/api/threads/thread-pinned/archive`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ client: "anon:e2e-archive", archived: true }) });
    });
    await page.goto(`/?tab=briefs&thread=thread-plain`);
    await page.getByRole("radio", { name: "Archived" }).click();
    await expect(page.getByText("Boston second apron constraints")).toBeVisible();

    const search = page.getByRole("searchbox", { name: "Search library" });
    await search.fill("stealth taxation");
    await expect(page.locator("mark").first()).toBeVisible({ timeout: 5_000 });
    await evidenceShot(page, testInfo, "archived-search");

    await search.fill("no such body text anywhere");
    await expect(page.getByText("No matching archived conversations")).toBeVisible({ timeout: 5_000 });
    await search.fill("");

    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByText("No archived conversations")).toBeVisible({ timeout: 5_000 });
    await evidenceShot(page, testInfo, "archived-restored");
  });
}
