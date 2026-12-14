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
  test(`stop keeps the queue paused — explicit Send now delivers csv and comparison once ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=stop-stick-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("first question", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes,points\nalpha,12,8\nbeta,9,5") });
    await expect(page.locator(".prompt-bar").first(), "csv attachment chip stages").toContainText("rotations.csv");
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("queued csv comparison follow-up", { delay: 5 });
    await composer.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel queued message" })).toBeVisible();
    expect(probe.count(), "queueing fires no request").toBe(1);

    const stopButton = page.getByRole("button", { name: "Stop response" });
    await expect(stopButton).toBeVisible();
    await stopButton.click();
    await settle(page, 400);
    expect(probe.count(), "stop does not trigger the queued send").toBe(1);
    const sendNow = page.getByRole("button", { name: "Send queued message now" });
    await expect(sendNow, "paused queue exposes Send now").toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "paused queue keeps Cancel").toBeVisible();
    await evidenceShot(page, testInfo, `stop-stick-paused-${entry.name}`);

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("newer typing after stop", { delay: 5 });
    await sendNow.click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    expect(probe.count(), "exactly one explicit send").toBe(2);
    const sent = probe.bodies()[1] as { q?: string; context?: { kind?: string; entities?: { user_files?: { name?: string; content?: string }[]; players?: string[] } } };
    expect(sent.q, "queued text delivers").toBe("queued csv comparison follow-up");
    const files = sent.context?.entities?.user_files ?? [];
    expect(files.some(file => file.name === "rotations.csv" && (file.content ?? "").includes("alpha,12,8")), "csv content intact in the explicit send").toBe(true);
    expect(sent.context?.entities?.user_files?.length ?? 0, "staged context rides the explicit send").toBeGreaterThan(0);
    expect(await composer.inputValue(), "newer typing preserved").toBe("newer typing after stop");
    await settle(page, 300);
    expect(probe.count(), "no further automatic requests").toBe(2);
    await evidenceShot(page, testInfo, `stop-stick-sent-${entry.name}`);
  });
}
