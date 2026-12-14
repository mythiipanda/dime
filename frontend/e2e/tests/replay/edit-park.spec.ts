import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-edit-park";

async function installBackend(page: Page, options: { runsDelayMs?: number } = {}): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    if (runsMatch && options.runsDelayMs) await new Promise(resolve => setTimeout(resolve, options.runsDelayMs));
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
      await expect(page.locator(".prompt-bar").first(), `${cancelKind} drops the edit-only csv`).not.toContainText("rotations.csv");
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

  test(`reload mid-edit restores the selection and the next keystroke ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-reloadsel-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("How deep is Boston over the cap?").first()).toBeVisible({ timeout: 15_000 });
    await settle(page, 300);

    const draft = "compare the biggest contracts instead";
    await composer.click();
    await composer.fill(draft);
    await expect(composer).toHaveValue(draft);
    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(8, 11));

    await page.getByRole("button", { name: "Edit question" }).first().click();
    await expect(composer).toHaveValue("How deep is Boston over the cap?");
    await composer.fill("Revised question");
    await expect(composer).toHaveValue("Revised question");

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("How deep is Boston over the cap?").first(), "history loaded after reload").toBeVisible({ timeout: 15_000 });
    await expect(back, "the parked draft restores after reload").toHaveValue(draft, { timeout: 15_000 });

    const endpoints = await back.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);
    expect(endpoints[0], "selection start restored to the parked range").toBe(8);
    expect(endpoints[1], "selection end restored to the parked range").toBe(11);

    await page.keyboard.type("those", { delay: 60 });
    await expect(back, "the next keystroke replaces only the selected word").toHaveValue("compare those biggest contracts instead");
    expect(probe.count(), "restoring sends nothing").toBe(0);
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

test("reload mid-edit restores the long draft textarea scroll 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  await installBackend(page);
  await page.goto(`/?tab=chat&thread=${THREAD}-reloadscroll`);
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("How deep is Boston over the cap?").first()).toBeVisible({ timeout: 15_000 });
  await settle(page, 300);

  const longDraft = Array.from({ length: 17 }, () => "Compare the two biggest contracts.").join("\n") + " instead";
  await composer.click();
  await composer.fill(longDraft);
  await expect(composer).toHaveValue(longDraft);
  const sel: [number, number] = [longDraft.length - 12, longDraft.length - 9];
  const inputScrollBefore = await composer.evaluate((el, range) => {
    const input = el as HTMLTextAreaElement;
    input.scrollTop = 240;
    input.setSelectionRange(range[0], range[1]);
    return input.scrollTop;
  }, sel);
  expect(inputScrollBefore, "a long draft scrolls inside the textarea").toBeGreaterThan(100);

  await page.getByRole("button", { name: "Edit question" }).first().click();
  await expect(composer).toHaveValue("How deep is Boston over the cap?");

  await page.reload();
  const back = page.getByRole("textbox", { name: "Message Dime" });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("How deep is Boston over the cap?").first(), "history loaded after reload").toBeVisible({ timeout: 15_000 });
  await expect(back, "the long parked draft restores after reload").toHaveValue(longDraft, { timeout: 15_000 });

  await expect.poll(async () => back.evaluate(el => {
    const input = el as HTMLTextAreaElement;
    return document.activeElement === input ? [input.selectionStart, input.selectionEnd] : null;
  }), "the long-draft selection survives reload").toEqual(sel);
  await expect.poll(async () => back.evaluate(el => (el as HTMLTextAreaElement).scrollTop), "the textarea scroll survives reload on the final textarea").toBeGreaterThan(100);
});

test("slow history reload restores the long draft scroll once, never fighting the user 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  await installBackend(page, { runsDelayMs: 1000 });
  await page.goto(`/?tab=chat&thread=${THREAD}-slowhist`);
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("How deep is Boston over the cap?").first()).toBeVisible({ timeout: 15_000 });
  await settle(page, 300);

  const longDraft = Array.from({ length: 17 }, () => "Compare the two biggest contracts.").join("\n") + " instead";
  await composer.click();
  await composer.fill(longDraft);
  await expect(composer).toHaveValue(longDraft);
  const inputScrollBefore = await composer.evaluate((el: HTMLTextAreaElement) => {
    el.scrollTop = 240;
    el.setSelectionRange(el.value.length - 12, el.value.length - 9);
    return el.scrollTop;
  });
  expect(inputScrollBefore, "a long draft scrolls inside the textarea").toBeGreaterThan(100);

  await page.getByRole("button", { name: "Edit question" }).first().click();
  await expect(composer).toHaveValue("How deep is Boston over the cap?");

  await page.reload();
  const back = page.getByRole("textbox", { name: "Message Dime" });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await expect(back, "the long parked draft restores during slow history").toHaveValue(longDraft, { timeout: 15_000 });
  await expect(page.getByText("How deep is Boston over the cap?").first(), "history eventually loads").toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => back.evaluate(el => (el as HTMLTextAreaElement).scrollTop), "the textarea scroll survives the slow-history reload").toBeGreaterThan(100);
  const revealed = await back.evaluate((el: HTMLTextAreaElement) => {
    const line = el.scrollHeight / el.value.split("\n").length;
    const topLine = Math.floor(el.scrollTop / Math.max(1, line));
    return { selStart: el.selectionStart, selEnd: el.selectionEnd, topLine, scroll: el.scrollTop };
  });
  expect(revealed.selEnd - revealed.selStart, "the selected word survives the slow reload").toBe(3);
});

test("immediate ctrl+home after reload never snaps back 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  await installBackend(page);
  await page.goto(`/?tab=chat&thread=${THREAD}-homerace`);
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("How deep is Boston over the cap?").first()).toBeVisible({ timeout: 15_000 });
  await settle(page, 300);

  const longDraft = Array.from({ length: 17 }, () => "Compare the two biggest contracts.").join("\n") + " instead";
  await composer.click();
  await composer.fill(longDraft);
  await expect(composer).toHaveValue(longDraft);
  await composer.evaluate((el: HTMLTextAreaElement) => {
    el.scrollTop = 240;
    el.setSelectionRange(el.value.length - 12, el.value.length - 9);
  });

  await page.getByRole("button", { name: "Edit question" }).first().click();
  await expect(composer).toHaveValue("How deep is Boston over the cap?");

  await page.reload();
  const back = page.getByRole("textbox", { name: "Message Dime" });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await expect(back, "the long parked draft restores").toHaveValue(longDraft, { timeout: 15_000 });
  await back.click();
  await page.keyboard.press("Control+Home");
  const jumped = await back.evaluate((el: HTMLTextAreaElement) => el.scrollTop);
  expect(jumped, "ctrl+home reaches the top").toBeLessThanOrEqual(40);
  await page.waitForTimeout(900);
  const settled = await back.evaluate((el: HTMLTextAreaElement) => el.scrollTop);
  expect(Math.abs(settled - jumped), "the user's ctrl+home never snaps back").toBeLessThanOrEqual(2);
});

async function fileInputSet(page: Page): Promise<void> {
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
}
