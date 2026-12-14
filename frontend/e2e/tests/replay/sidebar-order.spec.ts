import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREADS = [
  { id: "thread-newest", title: "Newest rotation talk", updated: "2026-12-12T10:10:00Z", turns: 4 },
  { id: "thread-middle", title: "Cap sheet questions", updated: "2026-12-10T10:10:00Z", turns: 6 },
  { id: "thread-oldest", title: "Old draft night debate", updated: "2026-12-01T10:10:00Z", turns: 8 },
];
const DRAFT = "follow up on the second apron part";
const BODIES: Record<string, string> = {
  "thread-newest": "rotation talk about the bench units closing games",
  "thread-middle": "cap sheet questions covering the stealth taxation window",
  "thread-oldest": "old draft night debate with the second apron part",
};

async function installSeededBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const phrase = (url.searchParams.get("query") ?? "").trim().toLowerCase();
    const matched = phrase
      ? THREADS.filter(row => row.title.toLowerCase().includes(phrase) || (BODIES[row.id] ?? "").toLowerCase().includes(phrase))
      : THREADS;
    const body = url.pathname === "/api/threads"
      ? { threads: matched }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function orderPositions(page: Page): Promise<Record<string, number>> {
  return page.locator(".dime-sidebar").evaluate(el => {
    const rows = [...el.querySelectorAll("button.sidebar-row, label.sidebar-search, .sidebar-recents-heading")];
    const labels = rows.map(row => row.tagName === "LABEL" ? "Search chats" : (row.textContent ?? "").trim());
    const find = (needle: string) => labels.findIndex(label => label.includes(needle));
    return { newChat: find("New chat"), search: labels.indexOf("Search chats"), chats: find("Chats"), tools: find("Tools") };
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar order, search and draft continuity ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    await page.goto(`/?tab=chat&thread=thread-newest`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await openSidebarNav(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");

    const order = await orderPositions(page);
    expect(order.newChat, "new chat row first").toBeGreaterThanOrEqual(0);
    expect(order.search, "search input directly after new chat").toBe(order.newChat + 1);
    expect(order.search).toBeLessThan(order.chats);
    expect(order.chats, "tools after conversations").toBeLessThan(order.tools);

    const region = sidebar.getByRole("region", { name: "Recent conversations" });
    await expect(region).toBeVisible();
    const recents = await region.evaluate(el => [...el.querySelectorAll("button[title]")].map(row => row.getAttribute("title")));
    expect(recents, "recents are newest-first").toEqual(["Newest rotation talk", "Cap sheet questions", "Old draft night debate"]);
    const current = await region.evaluate(el => el.querySelector("[aria-current=page]")?.getAttribute("title"));
    expect(current, "current thread is marked").toBe("Newest rotation talk");

    const searchBox = sidebar.getByRole("textbox", { name: "Search chats" });
    await expect(searchBox, "search is visible regardless of collection size").toBeVisible();
    await searchBox.fill("draft night");
    await expect(region.locator('button[title="Old draft night debate"]')).toBeVisible();
    await expect(region.locator('button[title="Newest rotation talk"]')).toHaveCount(0);
    await region.locator('button[title="Old draft night debate"]').click();
    await expect(page).toHaveURL(/thread=thread-oldest/);

    await composer.click();
    await composer.pressSequentially(DRAFT, { delay: 5 });
    await expect(composer).toHaveValue(DRAFT);

    await openSidebarNav(page, entry.width);
    await searchBox.fill("");
    await expect(page).not.toHaveURL(/sq=/);
    await page.reload();
    await openSidebarNav(page, entry.width);
    await expect(page.locator(".composer-input").first(), "draft survives behind the modal drawer").toHaveValue(DRAFT, { timeout: 15_000 });
    await expect(page).toHaveURL(/thread=thread-oldest/);

    const orderAfter = await orderPositions(page);
    expect(orderAfter, "order parity survives reload").toEqual(order);

    await settle(page, 400);
    await evidenceShot(page, testInfo, "sidebar-order");
  });

  test(`sidebar pinning and show all ${entry.name}`, async ({ page }, testInfo) => {
    test.skip(entry.width < 760, "pinning covered at desktop width");
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    const manyThreads = Array.from({ length: 14 }, (_, index) => ({ id: `thread-${index}`, title: `Conversation ${index + 1}`, updated: new Date(Date.UTC(2026, 11, 12 - index, 10)).toISOString(), turns: 2 }));
    await page.route("**/api/threads**", async route => {
      await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ threads: manyThreads }) });
    });
    await page.goto(`/?tab=chat&thread=thread-0`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    const sidebar = page.locator(".dime-sidebar");
    const region = sidebar.getByRole("region", { name: "Recent conversations" });
    await expect(region.locator('button[title="Conversation 1"]')).toBeVisible({ timeout: 15_000 });

    const visibleCount = await region.evaluate(el => el.querySelectorAll(".sidebar-recent-row").length);
    expect(visibleCount, "recents list is capped").toBeLessThanOrEqual(10);
    await region.getByRole("button", { name: "Show all" }).click();
    const expandedCount = await region.evaluate(el => el.querySelectorAll(".sidebar-recent-row").length);
    expect(expandedCount, "show all expands the list").toBe(14);

    await region.locator('button[title="Conversation 1"]').hover();
    await region.getByRole("button", { name: "Pin conversation" }).first().click();
    const pinnedRegion = sidebar.getByRole("region", { name: "Pinned conversations" });
    await expect(pinnedRegion.locator('button[title="Conversation 1"]')).toBeVisible();
    await expect(region.locator('button[title="Conversation 1"]')).toHaveCount(0);

    await page.reload();
    await expect(sidebar.getByRole("region", { name: "Pinned conversations" }).locator('button[title="Conversation 1"]')).toBeVisible({ timeout: 15_000 });

    await settle(page, 400);
    await evidenceShot(page, testInfo, "sidebar-pinned");
  });

  test(`sidebar keeps the active chat visible beyond the cap ${entry.name}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: { width: entry.width, height: entry.height }, hasTouch: true });
    const page = await context.newPage();
    try {
      await installTheme(page, "dark");
      await installSeededBackend(page);
      const manyThreads = Array.from({ length: 14 }, (_, index) => ({ id: `thread-${index}`, title: `Conversation ${index + 1}`, updated: new Date(Date.UTC(2026, 11, 12 - index, 10)).toISOString(), turns: 2 }));
      await page.route("**/api/threads**", async route => {
        await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ threads: manyThreads }) });
      });
      await page.goto(`/?tab=chat&thread=thread-13`);
      await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
      await openSidebarNav(page, entry.width);
      const sidebar = page.locator(".dime-sidebar");
      const region = sidebar.getByRole("region", { name: "Recent conversations" });
      const activeRow = region.locator('button[title="Conversation 14"]');
      await expect(activeRow, "oldest active chat fully inside the viewport").toBeInViewport({ ratio: 1, timeout: 15_000 });
      await expect(activeRow, "active chat is marked").toHaveAttribute("aria-current", "page");
      const recency = await region.evaluate(el => [...el.querySelectorAll("button[title]")].map(row => row.getAttribute("title")));
      const titles = recency.filter(t => t !== null) as string[];
      expect(titles.indexOf("Conversation 14"), "active row keeps recency order after the capped ten").toBe(10);
      expect(titles.slice(0, 3), "newest-first order unchanged").toEqual(["Conversation 1", "Conversation 2", "Conversation 3"]);
      const pinsExposed = await region.evaluate(el => {
        const toggle = el.querySelector(".sidebar-pin-toggle");
        return toggle ? Number(getComputedStyle(toggle).opacity) : 0;
      });
      expect(pinsExposed, "touch devices expose the pin control without hover").toBe(1);

      await page.reload();
      await openSidebarNav(page, entry.width);
      const activeAfter = sidebar.getByRole("region", { name: "Recent conversations" }).locator('button[title="Conversation 14"]');
      await expect(activeAfter, "active chat fully inside the viewport after reload").toBeInViewport({ ratio: 1, timeout: 15_000 });
      await expect(activeAfter).toHaveAttribute("aria-current", "page");

      await settle(page, 300);
      await evidenceShot(page, testInfo, "sidebar-active-beyond-cap");
    } finally {
      await context.close();
    }
  });

  test(`sidebar body-phrase search ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    const queryRequests: string[] = [];
    await page.route("**/api/threads?**", async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("query")) queryRequests.push(url.searchParams.get("query") ?? "");
      await route.fallback();
    });
    await page.goto(`/?tab=chat&thread=thread-newest`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarNav(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    const region = sidebar.getByRole("region", { name: "Recent conversations" });

    const searchBox = sidebar.getByRole("textbox", { name: "Search chats" });
    await searchBox.pressSequentially("stealth taxation", { delay: 10 });
    await expect(region.locator('button[title="Cap sheet questions"]'), "body-only phrase finds the chat").toBeVisible({ timeout: 10_000 });
    await expect(region.locator('button[title="Newest rotation talk"]')).toHaveCount(0);
    expect(queryRequests.some(q => q.includes("stealth")), "server search fired with the phrase").toBe(true);

    await settle(page, 300);
    await evidenceShot(page, testInfo, "sidebar-body-search");

    await searchBox.fill("zzzz nothing matches");
    await expect(region.locator('button[title]')).toHaveCount(0, { timeout: 10_000 });
    await expect(region.getByText("No matching chats.")).toBeVisible();
  });

  test(`sidebar search keys results to the current query ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installSeededBackend(page);
    let releaseStealth: () => void = () => undefined;
    const stealthGate = new Promise<void>(resolve => { releaseStealth = resolve; });
    await page.route("**/api/threads?**", async route => {
      const url = new URL(route.request().url());
      if ((url.searchParams.get("query") ?? "").includes("stealth")) await stealthGate;
      await route.fallback();
    });
    await page.goto(`/?tab=chat&thread=thread-newest`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    await openSidebarNav(page, entry.width);
    const sidebar = page.locator(".dime-sidebar");
    const region = sidebar.getByRole("region", { name: "Recent conversations" });
    const searchBox = sidebar.getByRole("textbox", { name: "Search chats" });

    await searchBox.pressSequentially("stealth", { delay: 10 });
    await settle(page, 450);
    await expect(region.getByText("No matching chats."), "empty state deferred while body search is in flight").toHaveCount(0);

    await searchBox.fill("rotation");
    await expect(region.locator('button[title="Newest rotation talk"]'), "instant results for the current query").toBeVisible({ timeout: 10_000 });

    releaseStealth();
    await settle(page, 500);
    await expect(region.locator('button[title="Newest rotation talk"]'), "stale response does not overwrite current results").toBeVisible();
    await expect(region.locator('button[title="Cap sheet questions"]'), "stale results never render").toHaveCount(0);

    await settle(page, 200);
    await evidenceShot(page, testInfo, "sidebar-keyed-search");
  });
}
