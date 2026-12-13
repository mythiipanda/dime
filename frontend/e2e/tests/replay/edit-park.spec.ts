import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-edit-park";

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: THREAD, title: "Cap talk", updated: "2026-12-12T10:10:00Z", turns: 2 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: (runsMatch[1] ?? "").startsWith(THREAD) ? [{ question: "How deep is Boston over the cap?", answer: "Boston sits deep over the cap with limited flexibility.", tables: [], suggestions: [], created_at: "2026-12-12T10:00:00Z" }] : [] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function probeStreams(page: Page): Promise<{ count: () => number; bodies: () => Record<string, unknown>[] }> {
  const state = { count: 0, bodies: [] as Record<string, unknown>[] };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    try {
      state.bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    } catch {
      state.bodies.push({});
    }
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: final_answer\ndata: ${JSON.stringify({ text: "edited answer" })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { count: () => state.count, bodies: () => state.bodies };
}

async function seedComparisonHandoff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({
      text: "how does this comparison hold up?",
      source: "compare",
      createdAt: Date.now(),
      context: { kind: "compare", summary: "Staged comparison: Example A vs Example B", entities: { players: ["Example A", "Example B"] } },
    }));
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`editing an earlier question parks the draft, csv and comparison — resubmit restores them ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedComparisonHandoff(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer, "handoff comparison text lands in the draft").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.getByText("Staged comparison"), "comparison chip staged").toBeVisible();

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
    await expect(page.locator(".prompt-bar").first(), "csv attachment staged").toContainText("rotations.csv");

    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));

    await page.getByRole("button", { name: "Edit question" }).first().click();
    await expect(composer, "composer switches to the edited question").toHaveValue("How deep is Boston over the cap?");
    await expect(page.getByText("Staged comparison"), "comparison chip parked out of the edit").toHaveCount(0);
    expect(await page.locator(".prompt-bar").first().textContent(), "csv parked out of the edit").not.toContain("rotations.csv");

    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const sent = probe.bodies()[0] as { q?: string; context?: { kind?: string; entities?: { user_files?: unknown[]; players?: string[] } } };
    expect(sent.q, "the edited question submits").toBe("How deep is Boston over the cap?");
    expect(sent.context?.entities?.user_files?.length ?? 0, "no parked csv rides the edit").toBe(0);
    expect(sent.context?.entities?.players ?? [], "no parked comparison rides the edit").not.toContain("Example A");

    await expect(composer, "parked draft restored after the accepted resubmit").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.getByText("Staged comparison"), "comparison chip restored").toBeVisible();
    expect(await page.locator(".prompt-bar").first().textContent(), "csv restored").toContain("rotations.csv");
    const caret = await composer.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
    expect(caret, "caret restored to the parked position").toBe(7);
    await settle(page, 300);
    await evidenceShot(page, testInfo, `edit-park-restored-${entry.name}`);

    const chip = page.locator(".composer-context-chip").first();
    if (await chip.count()) {
      await chip.getByRole("button").first().click();
      await expect(page.getByText("Staged comparison"), "restored comparison remains dismissible").toHaveCount(0);
    }
  });


  test(`an edit-only csv never leaks into the restored draft — cancel and escape ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-leak-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await composer.fill("text-only draft in progress");

    for (const cancelKind of ["escape", "cancel-button"]) {
      await page.getByRole("button", { name: "Edit question" }).first().click();
      await expect(composer).toHaveValue("How deep is Boston over the cap?");
      await fileInputSet(page);
      expect(await page.locator(".prompt-bar").first().textContent(), "csv attaches during the edit").toContain("rotations.csv");
      if (cancelKind === "escape") await composer.press("Escape");
      else await page.getByRole("button", { name: "Cancel" }).first().click();
      await expect(composer, `${cancelKind} restores the text-only draft`).toHaveValue("text-only draft in progress");
      expect(await page.locator(".prompt-bar").first().textContent(), `${cancelKind} drops the edit-only csv`).not.toContain("rotations.csv");
    }

    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const sent = probe.bodies()[0] as { context?: { entities?: { user_files?: unknown[] } } };
    expect(sent.context?.entities?.user_files?.length ?? 0, "the restored draft sends with no attachment").toBe(0);
  });

  test(`leaving ask mid-edit restores the parked draft as a cancel ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedComparisonHandoff(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-remount-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer).toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await fileInputSet(page);
    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));

    for (const leaveKind of ["tab-switch", "reload"]) {
      await page.getByRole("button", { name: "Edit question" }).first().click();
      await expect(composer).toHaveValue("How deep is Boston over the cap?");
      if (leaveKind === "tab-switch") {
        await page.goto(`/?tab=data`);
        await page.goto(`/?tab=chat&thread=${THREAD}-remount-${entry.name}`);
      } else {
        await page.reload();
      }
      const back = page.getByRole("textbox", { name: "Message Dime" });
      await expect(back, `${leaveKind}: parked draft restored`).toHaveValue(/comparison hold up/, { timeout: 15_000 });
      await expect(page.getByText("Staged comparison"), `${leaveKind}: comparison chip restored`).toBeVisible();
      expect(await page.locator(".prompt-bar").first().textContent(), `${leaveKind}: csv restored`).toContain("rotations.csv");
      const caret = await back.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
      expect(caret, `${leaveKind}: caret restored`).toBe(7);
      expect(probe.count(), `${leaveKind}: restoring sends nothing`).toBe(0);
    }
  });

  test(`cancelling the edit restores the parked draft, csv and comparison ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedComparisonHandoff(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-cancel-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer).toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await fileInputSet(page);
    await page.getByRole("button", { name: "Edit question" }).first().click();
    await expect(composer).toHaveValue("How deep is Boston over the cap?");

    await page.getByRole("button", { name: "Cancel" }).first().click();
    await expect(composer, "cancel restores the parked draft").toHaveValue(/comparison hold up/);
    await expect(page.getByText("Staged comparison"), "cancel restores the comparison chip").toBeVisible();
    expect(await page.locator(".prompt-bar").first().textContent(), "cancel restores the csv").toContain("rotations.csv");
    expect(probe.count(), "cancelling sends nothing").toBe(0);
  });
}

async function fileInputSet(page: Page): Promise<void> {
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
}
