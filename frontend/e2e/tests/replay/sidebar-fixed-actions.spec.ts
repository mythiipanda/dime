import type { Browser, Locator, Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const CLIENT = "anon:fixedactions";
const THREAD_COUNT = 30;
const PINNED_COUNT = 17;
const ACTIVE_ID = `thread-${THREAD_COUNT - 1}`;

const THREADS = Array.from({ length: THREAD_COUNT }, (_, index) => ({
  id: `thread-${index}`,
  title: `Conversation ${index + 1}`,
  updated: new Date(Date.UTC(2026, 11, 12 - index, 10)).toISOString(),
  turns: 2,
}));
const PINNED_IDS = THREADS.slice(THREAD_COUNT - PINNED_COUNT).map(row => row.id);

const SERVER_SEARCH_DELAY_MS = 900;

function searchResultsFor(query: string) {
  const needle = query.trim().toLowerCase();
  return THREADS.filter(thread => thread.title.toLowerCase().includes(needle)).map(thread => ({
    ...thread,
    match: { excerpt: `Seeded answer body mentioning ${query.trim()} in passing.`, turn: 1, role: "ai" as const, occurrence: 0, offset: 0 },
  }));
}

async function installSeededBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const query = url.searchParams.get("query") ?? "";
    const body = url.pathname === "/api/threads" && query
      ? { threads: searchResultsFor(query) }
      : url.pathname === "/api/threads"
        ? { threads: THREADS }
        : url.pathname === "/api/models"
          ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
          : runsMatch
            ? { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] }
            : { ok: true };
    if (url.pathname === "/api/threads" && query) await new Promise(resolve => setTimeout(resolve, SERVER_SEARCH_DELAY_MS));
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function seedPins(page: Page): Promise<void> {
  await page.addInitScript(([client, pins]) => {
    window.localStorage.setItem("dime_client", client as string);
    window.localStorage.setItem(`dime_pinned_threads_${client}`, JSON.stringify(pins));
  }, [CLIENT, PINNED_IDS] as const);
}

async function bootPage(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    hasTouch: width < 760,
  });
  const page = await context.newPage();
  await installTheme(page, "dark");
  await installSeededBackend(page);
  await seedPins(page);
  return { context, page };
}

type FixedGeometry = {
  found: boolean; fixedBottom: number; navTop: number; rowTop: number; rowBottom: number;
  rowInsideNav: boolean; rowClearOfFixed: boolean; navScrollTop: number; navAtBottom: boolean;
};

function readFixedGeometry(page: Page): Promise<FixedGeometry> {
  return page.evaluate(() => {
    const fixed = document.querySelector(".sidebar-fixed-actions");
    const nav = document.querySelector(".sidebar-nav-scroll");
    const row = document.querySelector('.sidebar-nav-scroll [aria-current="page"]');
    if (!(fixed instanceof HTMLElement) || !(nav instanceof HTMLElement) || !(row instanceof HTMLElement)) {
      return { found: false, fixedBottom: 0, navTop: 0, rowTop: 0, rowBottom: 0, rowInsideNav: false, rowClearOfFixed: false, navScrollTop: -1, navAtBottom: false };
    }
    const f = fixed.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    return {
      found: true,
      fixedBottom: f.bottom,
      navTop: n.top,
      rowTop: r.top,
      rowBottom: r.bottom,
      rowInsideNav: r.top >= n.top - 1 && r.bottom <= n.bottom + 1,
      rowClearOfFixed: r.top >= f.bottom - 1,
      navScrollTop: nav.scrollTop,
      navAtBottom: nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 1,
    };
  });
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

type BelowSearchGeometry = { found: boolean; belowSearch: boolean; fullyVisible: boolean };

async function readBelowSearchGeometry(target: Locator, searchChrome: Locator, nav: Locator): Promise<BelowSearchGeometry> {
  try {
    const [t, s, n] = await Promise.all([target.boundingBox(), searchChrome.boundingBox(), nav.boundingBox()]);
    if (!t || !s || !n || t.height <= 0) return { found: false, belowSearch: false, fullyVisible: false };
    return {
      found: true,
      belowSearch: t.y >= s.y + s.height - 1,
      fullyVisible: t.y >= n.y - 1 && t.y + t.height <= n.y + n.height + 1,
    };
  } catch {
    return { found: false, belowSearch: false, fullyVisible: false };
  }
}

for (const entry of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
]) {
  test(`New chat and Search chats stay fixed and usable at the bottom of Tools ${entry.name}`, async ({ browser }, testInfo) => {
    const { context, page } = await bootPage(browser, entry.width, entry.height);
    try {
      await page.goto(`/?tab=chat&thread=${ACTIVE_ID}`);
      await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
      await openSidebarNav(page, entry.width);
      const sidebar = page.locator(".dime-sidebar");
      const fixed = sidebar.locator(".sidebar-fixed-actions");
      const nav = sidebar.locator(".sidebar-nav-scroll");
      const newChat = fixed.getByRole("button", { name: "New chat" });
      const search = fixed.getByRole("textbox", { name: "Search chats" });
      await expect(newChat).toBeVisible({ timeout: 15_000 });
      await expect(search).toBeVisible();
      const searchBox = await fixed.locator(".sidebar-search").boundingBox();
      expect(searchBox?.height, "Search chats keeps the width-appropriate control height").toBe(entry.width < 760 ? 44 : 32);
      await expect(sidebar.locator(`button[title="Conversation ${THREAD_COUNT}"]`)).toHaveCount(1, { timeout: 15_000 });

      await expect.poll(async () => readFixedGeometry(page), { message: "active row is inside the scroll region and clear of fixed chrome" }).toMatchObject({
        found: true,
        rowInsideNav: true,
        rowClearOfFixed: true,
      });
      const initial = await readFixedGeometry(page);
      expect(initial.fixedBottom, "fixed chrome ends above the scrolling region").toBeLessThanOrEqual(initial.navTop + 1);

      const moreTools = nav.getByRole("button", { name: /More tools/ });
      if (await moreTools.count()) await moreTools.first().click();
      await nav.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await expect.poll(async () => (await readFixedGeometry(page)).navAtBottom, { message: "the navigation reaches the bottom of Tools" }).toBe(true);

      await expect(newChat, "New chat remains visible after scrolling to the bottom").toBeVisible();
      await expect(search, "Search chats remains visible after scrolling to the bottom").toBeVisible();
      const scrolled = await readFixedGeometry(page);
      expect(scrolled.fixedBottom, "fixed chrome still ends above the scrolling region at bottom scroll").toBeLessThanOrEqual(scrolled.navTop + 1);
      expect(scrolled.navScrollTop, "the scrolling region really moved").toBeGreaterThan(0);

      await search.click();
      await page.keyboard.type("9");
      await expect(search).toHaveValue("9");
      await expect(search, "focus stays in the search field while filtering").toBeFocused();
      const searchChrome = fixed.locator(".sidebar-search");
      const chatsRegion = sidebar.locator('[aria-label="Recent conversations"]');
      const firstMatch = chatsRegion.locator('button[title="Conversation 9"]').first();
      await expect.poll(() => readBelowSearchGeometry(firstMatch, searchChrome, nav), { message: "the first match fits fully below the Search input" }).toMatchObject({ found: true, belowSearch: true, fullyVisible: true });
      await settle(page, 300);
      await evidenceShot(page, testInfo, "sidebar-fixed-actions-bottom");

      await search.fill("19");
      const serverHit = chatsRegion.locator(".sidebar-hit-excerpt").first();
      await expect(serverHit, "server search rows arrive after the delay").toBeVisible({ timeout: 10_000 });
      const serverMatch = chatsRegion.locator('button[title="Conversation 19"]').first();
      await expect.poll(() => readBelowSearchGeometry(serverMatch, searchChrome, nav), { message: "delayed server matches land fully below the Search input" }).toMatchObject({ found: true, belowSearch: true, fullyVisible: true });
      await evidenceShot(page, testInfo, "sidebar-fixed-actions-server-match");

      await search.fill("zzzz");
      const emptyState = chatsRegion.getByText("No matching chats");
      await expect(emptyState, "the empty state renders once the server returns no rows").toBeVisible({ timeout: 10_000 });
      await expect.poll(() => readBelowSearchGeometry(emptyState, searchChrome, nav), { message: "the empty state fits fully below the Search input" }).toMatchObject({ found: true, belowSearch: true, fullyVisible: true });

      await search.fill("");
      await expect.poll(async () => readFixedGeometry(page), { message: "clearing the query restores the active pin reveal" }).toMatchObject({ found: true, rowInsideNav: true, rowClearOfFixed: true });
      await expect(search, "focus stays in the search field after the query is cleared").toBeFocused();

      const before = new URL(page.url()).searchParams.get("thread");
      await newChat.click();
      await expect.poll(() => new URL(page.url()).searchParams.get("thread"), { message: "New chat remains clickable at bottom scroll" }).not.toBe(before);
    } finally {
      await context.close();
    }
  });
}
