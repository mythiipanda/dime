import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

test.use({ hasTouch: true });

const INITIAL = { id: "thread-apron", title: "what is the second apron impact for Boston", updated: "2026-12-12T10:10:00Z", turns: 2 };
const BODY = "Boston sits 4.1m over the second apron line";

async function installRenameBackend(page: Page, state: { failNext: boolean }) {
  const threads = [{ ...INITIAL }];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const renameMatch = url.pathname.match(/^\/api\/threads\/([^/]+)$/);
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    if (request.method() === "PATCH" && renameMatch) {
      const payload = request.postDataJSON() as { title?: string };
      const title = String(payload.title ?? "").trim().replace(/\s+/g, " ");
      if (!title) {
        await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "title required" }) });
        return;
      }
      if (state.failNext) {
        state.failNext = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "store unavailable" }) });
        return;
      }
      threads[0].title = title;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, title, thread: threads[0] }) });
      return;
    }
    const phrase = (url.searchParams.get("query") ?? "").trim().toLowerCase();
    const matched = phrase && !threads[0].title.toLowerCase().includes(phrase) && !BODY.toLowerCase().includes(phrase) ? [] : threads;
    const body = url.pathname === "/api/threads"
      ? { threads: phrase ? matched.map(row => ({ ...row, match: { excerpt: BODY, excerpt_start: BODY.toLowerCase().indexOf(phrase), excerpt_end: BODY.toLowerCase().indexOf(phrase) + phrase.length, turn: 1, role: "ai", occurrence: 0, offset: BODY.toLowerCase().indexOf(phrase) } })) : threads }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [{ question: INITIAL.title, answer: BODY, tables: [], suggestions: [], created_at: "2026-12-12T10:00:00Z" }] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar rename persists, preserves failures, and keeps body search ${entry.name}`, async ({ page, pageErrors }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    const state = { failNext: true };
    await installRenameBackend(page, state);
    await page.goto(`/?tab=chat&thread=${INITIAL.id}`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    if (entry.width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
    const sidebar = page.locator(".dime-sidebar");
    const row = sidebar.locator(`button[title="${INITIAL.title}"]`);
    await expect(row).toBeVisible();
    await row.hover();
    await sidebar.getByRole("button", { name: "Pin conversation" }).click();
    const pinnedRegion = sidebar.getByRole("region", { name: "Pinned conversations" });
    await expect(pinnedRegion.locator(`button[title="${INITIAL.title}"]`)).toBeVisible();

    const actions = pinnedRegion.getByRole("button", { name: `Actions for ${INITIAL.title}` });
    if (entry.width < 760) {
      const slots = await pinnedRegion.locator(".sidebar-recent-row").first().evaluate(rowElement => {
        const pin = rowElement.querySelector<HTMLButtonElement>(".sidebar-pin-toggle");
        const menu = rowElement.querySelector<HTMLButtonElement>(".sidebar-row-menu button");
        const row = rowElement.querySelector<HTMLElement>(".sidebar-row");
        if (!pin || !menu || !row) return null;
        const pinRect = pin.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        return {
          pinWidth: pinRect.width,
          pinHeight: pinRect.height,
          menuWidth: menuRect.width,
          menuHeight: menuRect.height,
          sharedGap: menuRect.left - pinRect.right,
          pinInsideRow: pinRect.left >= rowRect.left - 0.5 && pinRect.right <= rowRect.right + 0.5,
          menuInsideRow: menuRect.left >= rowRect.left - 0.5 && menuRect.right <= rowRect.right + 0.5,
          y: pinRect.top + pinRect.height / 2,
          pinEdgeX: menuRect.left - 2,
          menuEdgeX: menuRect.left + 2,
        };
      });
      expect(slots, "phone pin and actions slots measurable").toBeTruthy();
      if (slots) {
        expect(slots.pinWidth, "pin slot width").toBeCloseTo(44, 0);
        expect(slots.pinHeight, "pin slot height").toBeCloseTo(44, 0);
        expect(slots.menuWidth, "actions slot width").toBeCloseTo(44, 0);
        expect(slots.menuHeight, "actions slot height").toBeCloseTo(44, 0);
        expect(Math.abs(slots.sharedGap), `pin and actions slots adjacent without overlap ${JSON.stringify(slots)}`).toBeLessThanOrEqual(1);
        expect(slots.pinInsideRow && slots.menuInsideRow, `pin and actions slots inside row bounds ${JSON.stringify(slots)}`).toBe(true);

        await page.evaluate(() => {
          const target = window as unknown as { edgeTapTargets: string[] };
          target.edgeTapTargets = [];
          document.addEventListener("click", event => {
            const button = event.target instanceof Element ? event.target.closest("button") : null;
            target.edgeTapTargets.push(button?.getAttribute("aria-label") ?? button?.textContent ?? "unknown");
          }, { capture: true });
        });
        await page.touchscreen.tap(slots.menuEdgeX, slots.y);
        await expect(page.getByRole("button", { name: "Rename" }), "tap just right of the shared edge opens Actions").toBeVisible();
        await page.touchscreen.tap(slots.menuEdgeX, slots.y);
        await expect(page.getByRole("button", { name: "Rename" })).toHaveCount(0);
        await page.touchscreen.tap(slots.pinEdgeX, slots.y);
        await expect.poll(() => page.evaluate(() => {
          const targets = (window as unknown as { edgeTapTargets: string[] }).edgeTapTargets;
          return { first: targets[0], last: targets[targets.length - 1] };
        })).toEqual({ first: `Actions for ${INITIAL.title}`, last: "Unpin conversation" });
        await sidebar.getByRole("button", { name: "Pin conversation" }).first().click();
        await expect(pinnedRegion.locator(`button[title="${INITIAL.title}"]`)).toBeVisible();
      }
    }
    await actions.click();
    const renameItem = page.getByRole("button", { name: "Rename" });
    if (entry.width < 760) {
      const itemBox = await renameItem.boundingBox();
      expect(itemBox?.width ?? 0, "phone Rename menu-item width").toBeGreaterThanOrEqual(44);
      expect(itemBox?.height ?? 0, "phone Rename menu-item height").toBeGreaterThanOrEqual(44);
    }
    await renameItem.click();
    const input = sidebar.getByRole("textbox", { name: `Rename ${INITIAL.title}` });
    await expect(input).toBeFocused();
    if (entry.width < 760) {
      const inputBox = await input.boundingBox();
      expect(inputBox?.height ?? 0, "phone rename input touch target").toBeGreaterThanOrEqual(44);
    }

    await input.fill("   ");
    await input.press("Enter");
    await expect(sidebar.getByText("Enter a chat title.")).toBeVisible();
    await expect(input).toHaveValue("   ");

    await input.fill("Boston apron constraints");
    const consoleBaseline = pageErrors.length;
    await input.press("Enter");
    await expect(sidebar.getByText("The title could not be saved. Try again.")).toBeVisible();
    await expect.poll(() => pageErrors.length).toBeGreaterThan(consoleBaseline);
    const expectedFailureLogs = pageErrors.splice(consoleBaseline);
    expect(expectedFailureLogs.some(line => line.includes("503"))).toBe(true);
    await expect(input).toHaveValue("Boston apron constraints");
    await expect(input).toBeFocused();

    await input.press("Enter");
    const renamedRow = pinnedRegion.locator('button[title="Boston apron constraints"]');
    await expect(renamedRow).toBeVisible();
    await expect(renamedRow).toBeFocused();
    await expect(page.locator(".dime-top-tab")).toContainText("Boston apron constraints");
    await expect(pinnedRegion.locator(`button[title="${INITIAL.title}"]`)).toHaveCount(0);

    await page.reload();
    if (entry.width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(sidebar.getByRole("region", { name: "Pinned conversations" }).locator('button[title="Boston apron constraints"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".dime-top-tab")).toContainText("Boston apron constraints");

    await sidebar.getByRole("textbox", { name: "Search chats" }).fill("second apron");
    const results = sidebar.getByRole("region", { name: "Recent conversations" });
    await expect(results.locator('button[title="Boston apron constraints"]'), "body text remains searchable after rename").toBeVisible({ timeout: 10_000 });
    await expect(results.locator("mark")).toContainText("second apron");

    await settle(page, 300);
    await evidenceShot(page, testInfo, "sidebar-rename");
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`sidebar rename refreshes active search in place ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    const state = { failNext: false };
    await installRenameBackend(page, state);
    await page.goto(`/?tab=chat&thread=${INITIAL.id}`);
    await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
    if (entry.width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
    const sidebar = page.locator(".dime-sidebar");

    await sidebar.getByRole("textbox", { name: "Search chats" }).fill("second apron");
    const results = sidebar.getByRole("region", { name: "Recent conversations" });
    const hit = results.locator(`button[title="${INITIAL.title}"]`);
    await expect(hit).toBeVisible({ timeout: 10_000 });
    await expect(results.locator("mark")).toContainText("second apron");

    await results.getByRole("button", { name: `Actions for ${INITIAL.title}` }).click();
    await page.getByRole("button", { name: "Rename" }).click();
    const input = sidebar.getByRole("textbox", { name: `Rename ${INITIAL.title}` });
    await expect(input).toBeFocused();
    const LONG_TITLE = "Boston apron constraints and the second apron dynasty window outlook for the roster";
    await input.fill(LONG_TITLE);
    if (entry.width < 760) {
      const save = sidebar.getByRole("button", { name: "Save", exact: true });
      await expect(save).toBeVisible();
      const saveBox = await save.boundingBox();
      expect(saveBox?.height ?? 0, "phone Save action touch target").toBeGreaterThanOrEqual(44);
      const cancel = sidebar.getByRole("button", { name: "Cancel", exact: true });
      await expect(cancel).toBeVisible();
      const cancelBox = await cancel.boundingBox();
      expect(cancelBox?.height ?? 0, "phone Cancel action touch target").toBeGreaterThanOrEqual(44);
      await save.tap();
    } else {
      await input.press("Enter");
    }

    const renamedHit = results.locator(`button[title="${LONG_TITLE}"]`);
    await expect(renamedHit, "active search result reflects the new title without a requery").toBeVisible();
    await expect(renamedHit, "accessible name is the full renamed title").toHaveAccessibleName(LONG_TITLE);
    await expect(renamedHit, "matched excerpt survives in the accessible description").toHaveAccessibleDescription(/second apron/i);
    await expect(results.locator("mark"), "excerpt highlight survives the rename").toContainText("second apron");
    await expect(results.locator(`button[title="${INITIAL.title}"]`)).toHaveCount(0);

    const menuBox = await results.getByRole("button", { name: `Actions for ${LONG_TITLE}` }).boundingBox();
    const titleBox = await renamedHit.locator(".truncate").first().boundingBox();
    const markBox = await results.locator("mark").boundingBox();
    expect(menuBox, "row menu measurable").toBeTruthy();
    if (menuBox && titleBox) {
      expect(titleBox.x + titleBox.width, "long title truncates clear of the actions menu").toBeLessThanOrEqual(menuBox.x + 1);
    }
    if (menuBox && markBox) {
      expect(markBox.x + markBox.width, "highlighted match stays clear of the actions menu").toBeLessThanOrEqual(menuBox.x + 1);
    }

    await sidebar.getByRole("textbox", { name: "Search chats" }).fill("");
    const plainRow = sidebar.locator(`button[title="${LONG_TITLE}"]`).first();
    await expect(plainRow).toBeVisible();
    const plainMenuBox = await sidebar.getByRole("button", { name: `Actions for ${LONG_TITLE}` }).first().boundingBox();
    const plainTitleBox = await plainRow.locator(".sidebar-thread-title").first().boundingBox();
    const dateLocator = plainRow.locator(".sidebar-thread-date").first();
    const dateBox = (await dateLocator.count()) > 0 ? await dateLocator.boundingBox() : null;
    if (plainMenuBox && plainTitleBox) {
      expect(plainTitleBox.x + plainTitleBox.width, "plain-row long title stays clear of the actions menu").toBeLessThanOrEqual(plainMenuBox.x + 1);
    }
    if (plainMenuBox && dateBox) {
      expect(dateBox.x + dateBox.width, "plain-row date stays clear of the actions menu").toBeLessThanOrEqual(plainMenuBox.x + 1);
    }
    if (entry.width < 760) {
      const pinToggle = sidebar.getByRole("button", { name: "Pin conversation" }).first();
      await expect(pinToggle).toBeVisible();
      await pinToggle.tap();
      await expect(sidebar.getByRole("button", { name: "Unpin conversation" }).first(), "adjacent pin toggle still works beside the reserved menu space").toBeVisible();
    }
    await settle(page, 300);
    await evidenceShot(page, testInfo, `sidebar-rename-search-${entry.name}`);
  });
}

test("sidebar rename cancel button discards edits on phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  const state = { failNext: false };
  await installRenameBackend(page, state);
  await page.goto(`/?tab=chat&thread=${INITIAL.id}`);
  await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const sidebar = page.locator(".dime-sidebar");
  await sidebar.locator(`button[title="${INITIAL.title}"]`).hover();
  await sidebar.getByRole("button", { name: `Actions for ${INITIAL.title}` }).click();
  await page.getByRole("button", { name: "Rename" }).click();
  const input = sidebar.getByRole("textbox", { name: `Rename ${INITIAL.title}` });
  await input.fill("Discarded phone title");
  await sidebar.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(sidebar.locator('input[aria-label^="Rename "]')).toHaveCount(0);
  await expect(sidebar.locator(`button[title="${INITIAL.title}"]`)).toBeVisible();
});
