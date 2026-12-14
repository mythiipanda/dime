import type { Page, Route } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREADS = [
  { id: "thread-newest", title: "Newest rotation talk", updated: "2026-12-12T10:10:00Z", turns: 4 },
  { id: "thread-middle", title: "Cap sheet questions", updated: "2026-12-10T10:10:00Z", turns: 6 },
  { id: "thread-oldest", title: "Old draft night debate", updated: "2026-12-01T10:10:00Z", turns: 8 },
];
const DRAFT = "keep this draft while search recovers";
const EXCERPT = "The hidden stealth taxation window matters here";
const MATCH_START = EXCERPT.indexOf("stealth");
const BODY_HIT = {
  ...THREADS[1],
  match: {
    excerpt: EXCERPT,
    excerpt_start: MATCH_START,
    excerpt_end: MATCH_START + "stealth".length,
    turn: 2,
    role: "ai",
    occurrence: 0,
    offset: MATCH_START,
  },
};

function fulfillJson(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
}

async function installBaseApi(page: Page, searchHandler: (route: Route, query: string) => Promise<void>, threads: unknown[] = THREADS): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const query = (url.searchParams.get("query") ?? "").trim();
    if (url.pathname === "/api/threads" && query) {
      await searchHandler(route, query);
      return;
    }
    if (url.pathname === "/api/threads") {
      await fulfillJson(route, { threads });
      return;
    }
    if (url.pathname === "/api/models") {
      await fulfillJson(route, { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } });
      return;
    }
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    if (runsMatch) {
      await fulfillJson(route, { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] });
      return;
    }
    await fulfillJson(route, { ok: true });
  });
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function openSearchPage(page: Page, width: number) {
  await page.goto("/?tab=chat&thread=thread-newest");
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await composer.click();
  await composer.pressSequentially(DRAFT, { delay: 3 });
  await expect(composer).toHaveValue(DRAFT);
  await openSidebarNav(page, width);
  const sidebar = page.locator(".dime-sidebar");
  const searchBox = sidebar.getByRole("textbox", { name: "Search chats" });
  await expect(searchBox).toBeVisible();
  return { composer, sidebar, searchBox, region: sidebar.getByRole("region", { name: "Recent conversations" }) };
}

async function expectContinuity(page: Page, composer: ReturnType<Page["getByRole"]>, searchBox: ReturnType<Page["getByRole"]>, query: string) {
  await expect(page.locator(".composer-input").first(), "draft survives behind the modal drawer").toHaveValue(DRAFT);
  await expect(page).toHaveURL(new RegExp(`sq=${encodeURIComponent(query)}`));
  await expect(page).toHaveURL(/thread=thread-newest/);
  await expect(searchBox).toBeFocused();
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar search failure retry and body hit ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    let releaseFirstStealth: () => void = () => undefined;
    const firstStealthGate = new Promise<void>(resolve => { releaseFirstStealth = resolve; });
    let stealthRequests = 0;
    await installBaseApi(page, async (route, query) => {
      if (query === "rotation") {
        await fulfillJson(route, { threads: [THREADS[0]] });
        return;
      }
      if (query === "stealth") {
        stealthRequests += 1;
        if (stealthRequests === 1) {
          await firstStealthGate;
          await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "not-json" });
          return;
        }
        await fulfillJson(route, { threads: [BODY_HIT] });
        return;
      }
      await fulfillJson(route, { threads: [] });
    });

    const { composer, sidebar, searchBox, region } = await openSearchPage(page, entry.width);
    await searchBox.click();
    await searchBox.fill("rotation");
    await expect(region.locator('button[title="Newest rotation talk"]'), "instant title match remains visible").toBeVisible();
    await page.waitForTimeout(620);
    await expect(sidebar.getByText("Searching messages..."), "fast search never flashes the pending notice").toHaveCount(0);

    await searchBox.fill("stealth");
    await expect.poll(() => stealthRequests, "first body search starts").toBe(1);
    await expect(sidebar.getByText("Searching messages..."), "slow request announces itself").toBeVisible({ timeout: 2_000 });
    await expect(region.getByText("No matching chats."), "pending search never uses the empty state").toHaveCount(0);
    releaseFirstStealth();
    await expect(sidebar.getByText("Couldn't search messages"), "failure is explicit").toBeVisible({ timeout: 5_000 });
    await expect(sidebar.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(region.getByText("No matching chats."), "failed search never uses the empty state").toHaveCount(0);
    await expectContinuity(page, composer, searchBox, "stealth");

    await sidebar.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => stealthRequests, "retry issues a replacement request").toBe(2);
    await expect(region.locator('button[title="Cap sheet questions"]'), "retry recovers to a body-only hit").toBeVisible({ timeout: 5_000 });
    await expect(region.locator("mark"), "body hit excerpt stays highlighted").toHaveText("stealth");
    await expect(sidebar.getByText("Couldn't search messages")).toHaveCount(0);
    await expectContinuity(page, composer, searchBox, "stealth");

    await settle(page, 300);
    await evidenceShot(page, testInfo, "sidebar-search-recovered");
  });

  test(`sidebar search empty history states ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    let releaseFirstStealth: () => void = () => undefined;
    const firstStealthGate = new Promise<void>(resolve => { releaseFirstStealth = resolve; });
    let stealthRequests = 0;
    await installBaseApi(page, async (route, query) => {
      if (query === "stealth") {
        stealthRequests += 1;
        if (stealthRequests === 1) {
          await firstStealthGate;
          await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "not-json" });
          return;
        }
        await fulfillJson(route, { threads: [BODY_HIT] });
        return;
      }
      await fulfillJson(route, { threads: [] });
    }, []);

    await page.goto("/?tab=chat");
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await composer.click();
    await composer.pressSequentially(DRAFT, { delay: 3 });
    await expect(composer).toHaveValue(DRAFT);
    await openSidebarNav(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    const searchBox = sidebar.getByRole("textbox", { name: "Search chats" });
    await expect(searchBox).toBeVisible();
    const region = sidebar.getByRole("region", { name: "Recent conversations" });
    const expectEmptyContinuity = async (query: string) => {
      await expect(page.locator(".composer-input").first(), "draft survives behind the modal drawer").toHaveValue(DRAFT);
      await expect(page).toHaveURL(new RegExp(`sq=${encodeURIComponent(query)}`));
      await expect(page).toHaveURL(/tab=chat/);
      await expect(searchBox).toBeFocused();
    };

    await searchBox.click();
    await searchBox.fill("z");
    await expect(region, "one-character search renders the chats region with zero recents").toBeVisible();
    await expect(region.getByText("No matching chats."), "one-character no-match empty state is visible").toBeVisible({ timeout: 5_000 });
    await expectEmptyContinuity("z");

    await searchBox.fill("stealth");
    await expect.poll(() => stealthRequests, "first body search starts").toBe(1);
    await expect(sidebar.getByText("Searching messages..."), "slow request announces itself with zero recents").toBeVisible({ timeout: 2_000 });
    await expect(region.getByText("No matching chats."), "pending search never uses the empty state").toHaveCount(0);
    releaseFirstStealth();
    await expect(sidebar.getByText("Couldn't search messages"), "failure is explicit with zero recents").toBeVisible({ timeout: 5_000 });
    await expect(sidebar.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(region.getByText("No matching chats."), "failed search never uses the empty state").toHaveCount(0);
    await expectEmptyContinuity("stealth");

    await sidebar.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => stealthRequests, "retry issues a replacement request").toBe(2);
    await expect(region.locator('button[title="Cap sheet questions"]'), "retry recovers to a body-only hit with zero recents").toBeVisible({ timeout: 5_000 });
    await expect(region.locator("mark"), "body hit excerpt stays highlighted").toHaveText("stealth");
    await expect(sidebar.getByText("Couldn't search messages")).toHaveCount(0);
    await expectEmptyContinuity("stealth");

    await settle(page, 300);
    await evidenceShot(page, testInfo, "sidebar-search-empty-history-recovered");
  });

  test(`sidebar search stale response stays keyed to the current query ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    let releaseStale: () => void = () => undefined;
    const staleGate = new Promise<void>(resolve => { releaseStale = resolve; });
    let staleRequests = 0;
    await installBaseApi(page, async (route, query) => {
      if (query === "stalebody") {
        staleRequests += 1;
        await staleGate;
        await fulfillJson(route, { threads: [BODY_HIT] });
        return;
      }
      if (query === "rotation") {
        await fulfillJson(route, { threads: [THREADS[0]] });
        return;
      }
      await fulfillJson(route, { threads: [] });
    });

    const { composer, sidebar, searchBox, region } = await openSearchPage(page, entry.width);
    await searchBox.click();
    await searchBox.fill("stalebody");
    await expect.poll(() => staleRequests, "slow older search starts").toBe(1);
    await expect(sidebar.getByText("Searching messages..."), "slow older request announces itself").toBeVisible({ timeout: 2_000 });
    await searchBox.fill("rotation");
    await expect(region.locator('button[title="Newest rotation talk"]'), "current query keeps instant title results").toBeVisible({ timeout: 5_000 });
    await expectContinuity(page, composer, searchBox, "rotation");

    releaseStale();
    await page.waitForTimeout(650);
    await expect(region.locator('button[title="Newest rotation talk"]'), "stale response does not clobber current state").toBeVisible();
    await expect(region.locator('button[title="Cap sheet questions"]'), "stale body hit never renders").toHaveCount(0);
    await expect(sidebar.getByText("Couldn't search messages")).toHaveCount(0);
    await expect(sidebar.getByText("Searching messages...")).toHaveCount(0);
    await expectContinuity(page, composer, searchBox, "rotation");

    await settle(page, 250);
    await evidenceShot(page, testInfo, "sidebar-search-stale-safe");
  });
}
