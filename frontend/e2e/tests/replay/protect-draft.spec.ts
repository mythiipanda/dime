import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-protect";
const SUGGESTIONS = ["What about their bench net rating?", "Compare the wing rotations"];

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: THREAD, title: "Seeded cap talk", updated: "2026-12-12T10:10:00Z", turns: 2 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: runsMatch[1] === THREAD ? [{ question: "How deep is Boston over the cap?", answer: "Boston sits deep over the cap with limited flexibility.", tables: [], suggestions: SUGGESTIONS, created_at: "2026-12-12T10:00:00Z" }] : [] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function countStreamRequests(page: Page): Promise<() => number> {
  const counter = { count: 0 };
  await page.route("**/api/v2/chat/stream**", async route => {
    counter.count += 1;
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: "event: done\ndata: {}\n\n" });
  });
  return () => counter.count;
}

async function openNav(page: Page, width: number): Promise<void> {
  if (width < 760) await page.getByRole("button", { name: "Open navigation" }).click();
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`starters hide once a draft or attachment exists ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const streamCount = await countStreamRequests(page);
    await page.goto(`/?tab=chat&thread=protect-starters-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    const starterRows = page.locator(".chat-prompt-row");
    await expect(starterRows.first(), "starter rows render on an empty composer").toBeVisible();
    await expect(starterRows, "exactly three starters").toHaveCount(3);
    await expect(starterRows.nth(0), "first starter is the exact Boston question").toHaveText("Where did Boston take its shots in 2024-25?");
    await expect(starterRows.nth(1), "second starter is the exact Hornets question").toHaveText("Which Hornets lineups led in net rating in 2024-25?");
    await expect(starterRows.nth(2), "third starter is the exact Brooklyn question").toHaveText("How much cap room did Brooklyn have in July 2025?");
    expect(await starterRows.first().locator("button").count(), "each starter row is one plain text action — no per-starter send").toBe(1);
    await evidenceShot(page, testInfo, "starters-before");

    await page.getByRole("button", { name: "Composer actions" }).click();
    const emptyMenu = page.locator("[role=group][aria-label='Composer actions']");
    await expect(emptyMenu.getByText("Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?"), "trade starter stays available in the composer menu").toBeVisible();
    await expect(emptyMenu.getByText("Where did Boston take its shots in 2024-25?"), "no duplicate starter list under Attach").toBeHidden();
    await expect(emptyMenu.getByText("Attach CSV or text"), "attach stays available").toBeVisible();
    await page.keyboard.press("Escape");

    await starterRows.nth(2).locator("button").click();
    await expect(composer, "starter click inserts the exact question").toHaveValue("How much cap room did Brooklyn have in July 2025?");
    expect(streamCount(), "inserting a starter never fires a request").toBe(0);
    const caretState = await composer.evaluate(node => ({ focused: document.activeElement === node, atEnd: (node as HTMLTextAreaElement).selectionStart === (node as HTMLTextAreaElement).value.length }));
    expect(caretState.focused, "composer keeps focus after the insertion").toBe(true);
    expect(caretState.atEnd, "caret lands at the end of the inserted text").toBe(true);
    await expect(starterRows, "starter rows hide behind the inserted draft").toHaveCount(0);
    await composer.fill("");

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("half-written question", { delay: 5 });
    await expect(starterRows, "starter rows hide once a draft exists").toHaveCount(0);

    await page.getByRole("button", { name: "Composer actions" }).click();
    const menu = page.locator("[role=group][aria-label='Composer actions']");
    await expect(menu).toBeVisible();
    expect(await menu.locator(".composer-menu-row").count(), "menu keeps only attach and clear actions").toBeLessThanOrEqual(2);
    await expect(menu.getByText("Attach CSV or text"), "attach stays available").toBeVisible();
    await page.keyboard.press("Escape");

    await composer.fill("");
    await expect(starterRows.first(), "clearing the draft restores starter rows").toBeVisible();

    const fileInput = page.locator("input[type=file]");
    await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,min\nExample,32") });
    await expect(starterRows, "starter rows hide once an attachment exists").toHaveCount(0);
    await settle(page, 250);
    await evidenceShot(page, testInfo, "starters-after");
  });

  test(`follow-ups insert at the caret with zero outgoing requests ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const streamCount = await countStreamRequests(page);
    await page.goto(`/?tab=chat&thread=${THREAD}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    const pill = page.locator(".followup-pill", { hasText: SUGGESTIONS[0] });
    await expect(pill, "follow-up pills render for the restored run").toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("tell me more", { delay: 5 });
    await pill.click();
    await expect(composer).toHaveValue(`tell me more ${SUGGESTIONS[0]}`);
    expect(streamCount(), "clicking a follow-up never sends").toBe(0);
    const caretState = await composer.evaluate(node => ({ focused: document.activeElement === node, atEnd: (node as HTMLTextAreaElement).selectionStart === (node as HTMLTextAreaElement).value.length }));
    expect(caretState.focused, "composer keeps focus after insertion").toBe(true);
    expect(caretState.atEnd, "caret lands at the end of the inserted text").toBe(true);

    await composer.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(0, 0));
    await page.locator(".followup-pill", { hasText: SUGGESTIONS[1] }).click();
    await expect(composer).toHaveValue(`${SUGGESTIONS[1]} tell me more ${SUGGESTIONS[0]}`);
    expect(streamCount(), "second insertion still sends nothing").toBe(0);

    await settle(page, 250);
    await evidenceShot(page, testInfo, "followup-inserted");

    await page.getByRole("button", { name: "Send message" }).click();
    await expect.poll(() => streamCount(), { timeout: 5_000 }).toBe(1);
  });

  test(`staged comparison context protects the composer ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    await countStreamRequests(page);
    await page.addInitScript(() => {
      window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({
        text: "how does this comparison hold up?",
        source: "compare",
        createdAt: Date.now(),
        context: { kind: "compare", summary: "Staged comparison: Example A vs Example B", entities: { players: ["Example A", "Example B"] } },
      }));
    });
    await page.goto(`/?tab=chat&thread=protect-context-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer, "handoff text lands in the draft").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.locator(".chat-prompt-row"), "starter rows stay hidden behind staged context").toHaveCount(0);
    await expect(page.getByText("Staged comparison"), "context chip survives").toBeVisible();
    await settle(page, 250);
    await evidenceShot(page, testInfo, "staged-context");
  });

  test(`trade menu insertion keeps typed input landing in the composer ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const streamCount = await countStreamRequests(page);
    await page.goto(`/?tab=chat&thread=protect-trade-focus-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Composer actions" }).click();
    const tradeRow = page.locator(".composer-menu-row", { hasText: "Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?" });
    await expect(tradeRow, "trade prompt row present in the composer menu").toBeVisible();
    if (entry.width >= 760) {
      await tradeRow.focus();
      await tradeRow.press("Enter");
    } else {
      await tradeRow.click();
    }
    const tradeText = "Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?";
    await expect(composer, "trade prompt inserts into the composer").toHaveValue(tradeText);
    await expect(page.locator("[role=group][aria-label='Composer actions']"), "menu closes after selection").toHaveCount(0);
    await settle(page, 150);
    await page.keyboard.type(" this season", { delay: 5 });
    await expect(composer, "typing after close lands in the composer without refocusing").toHaveValue(`${tradeText} this season`);
    expect(streamCount(), "menu insertion and typing never fire a request").toBe(0);
    const caretState = await composer.evaluate(node => ({ focused: document.activeElement === node, atEnd: (node as HTMLTextAreaElement).selectionStart === (node as HTMLTextAreaElement).value.length }));
    expect(caretState.focused, "composer holds focus after the menu close").toBe(true);
    expect(caretState.atEnd, "caret sits at the end after typing").toBe(true);
  });
}
