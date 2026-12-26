import type { Browser, Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const CLIENT = "anon:scrollspec";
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

async function installSeededBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: THREADS }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [{ question: "seeded question", answer: "Seeded answer body.", tables: [], suggestions: [], created_at: "2026-12-01T10:00:00Z" }] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function seedPins(page: Page): Promise<void> {
  await page.addInitScript(([client, pins]) => {
    window.localStorage.setItem("dime_client", client as string);
    window.localStorage.setItem(`dime_pinned_threads_${client}`, JSON.stringify(pins));
  }, [CLIENT, PINNED_IDS] as const);
}

type Geometry = {
  found: boolean; insideList: boolean; insideNav: boolean; navScrollTop: number;
  rowTop: number; rowBottom: number; listTop: number; listBottom: number; navTop: number; navBottom: number;
};

function readGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const row = document.querySelector('.dime-sidebar .sidebar-recents-list [aria-current="page"]');
    if (!(row instanceof HTMLElement)) return { found: false, insideList: false, insideNav: false, navScrollTop: -1, rowTop: 0, rowBottom: 0, listTop: 0, listBottom: 0, navTop: 0, navBottom: 0 };
    const list = row.closest(".sidebar-recents-list");
    const nav = row.closest(".sidebar-nav-scroll");
    if (!(list instanceof HTMLElement) || !(nav instanceof HTMLElement)) return { found: false, insideList: false, insideNav: false, navScrollTop: -1, rowTop: 0, rowBottom: 0, listTop: 0, listBottom: 0, navTop: 0, navBottom: 0 };
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    return {
      found: true,
      insideList: r.top >= l.top - 1 && r.bottom <= l.bottom + 1,
      insideNav: r.top >= n.top - 1 && r.bottom <= n.bottom + 1,
      navScrollTop: nav.scrollTop,
      rowTop: r.top, rowBottom: r.bottom, listTop: l.top, listBottom: l.bottom, navTop: n.top, navBottom: n.bottom,
    };
  });
}

async function expectActiveRowSettled(page: Page, message: string): Promise<Geometry> {
  let geometry: Geometry | null = null;
  await expect.poll(async () => {
    geometry = await readGeometry(page);
    return geometry;
  }, { timeout: 12_000, message }).toMatchObject({ found: true, insideList: true, insideNav: true });
  return geometry as unknown as Geometry;
}

async function openSidebarNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

async function bootScrollPage(browser: Browser, width: number, height: number, motion: "reduce" | "no-preference") {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: motion,
    hasTouch: width < 760,
  });
  const page = await context.newPage();
  await installTheme(page, "dark");
  await installSeededBackend(page);
  await seedPins(page);
  return { context, page };
}

async function gotoActiveThread(page: Page, width: number): Promise<void> {
  await page.goto(`/ask?thread=${ACTIVE_ID}`);
  await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
  await openSidebarNav(page, width);
  const region = page.locator(".dime-sidebar").getByRole("region", { name: "Pinned conversations" });
  await expect(region.locator(`button[title="Conversation ${THREAD_COUNT}"]`)).toHaveCount(1, { timeout: 15_000 });
}

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const MOTIONS: ("reduce" | "no-preference")[] = ["reduce", "no-preference"];

for (const motion of MOTIONS) {
  for (const entry of VIEWPORTS) {
    test(`active pinned row settles inside both containers after reload ${motion} ${entry.name}`, async ({ browser }, testInfo) => {
      const { context, page } = await bootScrollPage(browser, entry.width, entry.height, motion);
      try {
        await gotoActiveThread(page, entry.width);
        const initial = await expectActiveRowSettled(page, "active pinned row fully inside the inner list and the outer nav on first load");
        expect(initial.navScrollTop, "one history scroller reveals the last pin").toBeGreaterThan(0);
        const pinList = page.getByRole("region", { name: "Pinned conversations" });
        expect(await pinList.evaluate(el => el.scrollHeight - el.clientHeight), "the pin list has no second scroll region").toBeLessThanOrEqual(1);

        await page.reload();
        await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
        await openSidebarNav(page, entry.width);
        const reloaded = await expectActiveRowSettled(page, "active pinned row fully inside both containers after reload");
        expect(reloaded.rowBottom, "reload restores the active row at the same position").toBeCloseTo(initial.rowBottom, 0);

        await page.locator(".sidebar-nav-scroll").evaluate(el => { el.scrollTop = 0; });
        await page.evaluate(() => {
          const row = document.querySelector('.sidebar-recent-row:has(button[title="Conversation 1"])');
          const toggle = row?.querySelector(".sidebar-pin-toggle");
          if (toggle instanceof HTMLElement) toggle.click();
        });
        await expect(page.locator('[aria-label="Pinned conversations"]').locator('button[title="Conversation 1"]')).toHaveCount(1, { timeout: 10_000 });
        const reReveal = await expectActiveRowSettled(page, "active row back inside both containers after the reveal re-runs");
        expect(reReveal.navScrollTop, "pinning a chat reveals the active row again").toBeGreaterThan(0);

        await settle(page, 300);
        await evidenceShot(page, testInfo, `sidebar-scroll-reload-${motion}`);
      } finally {
        await context.close();
      }
    });

    test(`unpin and repin settle the active row inside both containers ${motion} ${entry.name}`, async ({ browser }, testInfo) => {
      const { context, page } = await bootScrollPage(browser, entry.width, entry.height, motion);
      try {
        await gotoActiveThread(page, entry.width);
        await expectActiveRowSettled(page, "active pinned row inside both containers before unpin");
        const sidebar = page.locator(".dime-sidebar");
        const pinnedRegion = sidebar.getByRole("region", { name: "Pinned conversations" });
        const chatsRegion = sidebar.getByRole("region", { name: "Recent conversations" });
        const title = `Conversation ${THREAD_COUNT}`;
        const pinnedRow = () => pinnedRegion.locator(`.sidebar-recent-row:has(button[title="${title}"])`);
        const chatsRow = () => chatsRegion.locator(`.sidebar-recent-row:has(button[title="${title}"])`);

        await pinnedRow().locator(`button[title="${title}"]`).hover();
        await pinnedRow().getByRole("button", { name: "Unpin conversation" }).click();
        await expect(chatsRow().locator(`button[title="${title}"]`)).toHaveCount(1, { timeout: 10_000 });
        await expectActiveRowSettled(page, "active row inside both containers after unpin lands in chats");

        await chatsRow().locator(`button[title="${title}"]`).hover();
        await chatsRow().getByRole("button", { name: "Pin conversation" }).click();
        await expect(pinnedRow().locator(`button[title="${title}"]`)).toHaveCount(1, { timeout: 10_000 });
        await expectActiveRowSettled(page, "active row inside both containers after repin");

        await settle(page, 300);
        await evidenceShot(page, testInfo, `sidebar-scroll-repin-${motion}`);
      } finally {
        await context.close();
      }
    });

    test(`drawer reopen settles the active row inside both containers ${motion} ${entry.name}`, async ({ browser }, testInfo) => {
      test.skip(entry.width >= 760, "the drawer is a phone surface");
      const { context, page } = await bootScrollPage(browser, entry.width, entry.height, motion);
      try {
        await gotoActiveThread(page, entry.width);
        await expectActiveRowSettled(page, "active row inside both containers in the open drawer");
        await page.getByRole("button", { name: "Close navigation" }).click();
        await expect(page.locator(".dime-sidebar.is-mobile-open")).toHaveCount(0);
        await page.getByRole("button", { name: "Open navigation" }).click();
        await expectActiveRowSettled(page, "active row inside both containers after the drawer reopens");

        await settle(page, 300);
        await evidenceShot(page, testInfo, `sidebar-scroll-drawer-${motion}`);
      } finally {
        await context.close();
      }
    });
  }
}
