import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

type StreamProbe = {
  count: () => number;
  bodies: () => Record<string, unknown>[];
  releaseFirst: () => void;
};

async function gateFirstStream(page: Page): Promise<StreamProbe> {
  const state = { count: 0, bodies: [] as Record<string, unknown>[], release: () => {} };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    const mine = state.count;
    try {
      state.bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    } catch {
      state.bodies.push({});
    }
    if (mine === 1) {
      await new Promise<void>(resolve => { state.release = () => resolve(); });
    }
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: final_answer\ndata: ${JSON.stringify({ text: "replay answer" })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { count: () => state.count, bodies: () => state.bodies, releaseFirst: () => state.release() };
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`queued messages keep attachments and context, send exactly once ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=protect-queue-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("first question while idle", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes,points\nalpha,12,8\nbeta,9,5") });
    await expect(page.locator(".prompt-bar").first(), "csv attachment chip stages").toContainText("rotations.csv");
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("queued comparison follow-up", { delay: 5 });
    await composer.press("Enter");

    await expect(page.getByRole("button", { name: "Cancel queued message" }), "queued message exposes a cancel control").toBeVisible();
    await expect(composer, "composer clears only the accepted content").toHaveValue("");
    expect(probe.count(), "queueing fires no outgoing request").toBe(1);
    const queuedBubble = page.locator('[aria-label="Queued message sends when the current answer finishes"] .user-turn').first();
    await expect(queuedBubble).toBeVisible();
    await expect.poll(async () => queuedBubble.evaluate(el => {
      let node = el as HTMLElement | null;
      let opacity = 1;
      while (node) {
        opacity *= Number.parseFloat(getComputedStyle(node).opacity || "1");
        node = node.parentElement;
      }
      return opacity;
    }), { timeout: 10_000, message: "queued bubble settles to full opacity before capture" }).toBeGreaterThan(0.99);
    await evidenceShot(page, testInfo, "queued-visible");

    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("a brand new draft", { delay: 5 });
    probe.releaseFirst();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    await settle(page, 400);
    expect(probe.count(), "the queued message sends exactly once").toBe(2);
    const queued = probe.bodies()[1] as { q?: string; context?: { entities?: { user_files?: { name?: string; content?: string }[] } } };
    expect(queued.q, "queued text survives intact").toBe("queued comparison follow-up");
    const files = queued.context?.entities?.user_files ?? [];
    expect(files.some(file => String(file.content ?? "").includes("alpha,12,8")), "csv attachment survives the queue").toBe(true);
    expect(files.some(file => file.name === "rotations.csv"), "attachment name survives the queue").toBe(true);
    await expect(composer, "the newer draft survives the queued send").toHaveValue("a brand new draft");
    await evidenceShot(page, testInfo, "queued-sent");
  });

  test(`cancel discards the queued message ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=protect-queue-cancel-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("first question while idle", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("queued follow-up", { delay: 5 });
    await composer.press("Enter");
    const cancel = page.getByRole("button", { name: "Cancel queued message" });
    await expect(cancel).toBeVisible();
    await cancel.click();
    await expect(composer, "cancel restores the queued text to the empty composer").toHaveValue("queued follow-up");
    probe.releaseFirst();
    await settle(page, 800);
    expect(probe.count(), "cancelled queue never sends").toBe(1);
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`queue button taps once without stopping the stream ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=queue-button-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole("button", { name: "Queue message" }), "no queue button while idle").toHaveCount(0);
    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("first question while idle", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    await expect(page.getByRole("button", { name: "Queue message" }), "no queue button with an empty composer").toHaveCount(0);

    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("tapped queue message", { delay: 5 });
    const queueButton = page.getByRole("button", { name: "Queue message" });
    await expect(queueButton, "queue button appears while streaming with text").toBeVisible();
    await expect(queueButton).toBeEnabled();
    await evidenceShot(page, testInfo, "queue-button-offered");
    await queueButton.click();
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "tap queued exactly once").toBeVisible();
    await expect(composer).toHaveValue("");
    expect(probe.count(), "tapping queue fires no outgoing request").toBe(1);

    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("second draft while full", { delay: 5 });
    await expect(queueButton, "queue button disables while the queue is full").toBeDisabled();
    await queueButton.click({ force: true });
    await expect(composer, "disabled tap drops nothing").toHaveValue("second draft while full");
    await evidenceShot(page, testInfo, "queue-button-full");

    probe.releaseFirst();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    expect((probe.bodies()[1] as { q?: string }).q, "the tapped message drains").toBe("tapped queue message");
    await expect(composer, "the newer draft survives").toHaveValue("second draft while full");
  });
}
