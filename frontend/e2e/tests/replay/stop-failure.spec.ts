import type { Page } from "playwright/test";
import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function installFailureStream(page: Page): Promise<{ count: () => number; bodies: () => Record<string, unknown>[] }> {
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
      body: `event: failure\ndata: ${JSON.stringify({ kind: "execution_failure", message: "The warehouse timed out." })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { count: () => state.count, bodies: () => state.bodies };
}


async function installHeldStreams(page: Page): Promise<{ count: () => number; bodies: () => Record<string, unknown>[] }> {
  const state = { count: 0, bodies: [] as Record<string, unknown>[] };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    try {
      state.bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    } catch {
      state.bodies.push({});
    }
    await new Promise<void>(() => {});
  });
  return { count: () => state.count, bodies: () => state.bodies };
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`stop renders a quiet note with a secondary retry while the partial answer stays visible ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackendStub(page);
    await page.addInitScript(() => {
      (window as unknown as { __dimeReplayHold: () => Promise<void> }).__dimeReplayHold = () => new Promise<void>(() => {});
    });
    await page.goto(`/?tab=chat&replay=scouting&thread=stop-quiet-${entry.name}`);
    const stopButton = page.getByRole("button", { name: "Stop response" });
    await expect(stopButton).toBeVisible({ timeout: 15_000 });
    const liveAnswer = page.locator(".assistant-turn .agent-response-content").last();
    await expect(liveAnswer, "prose is streaming").toContainText("Gilgeous-Alexander", { timeout: 15_000 });
    const partialText = ((await liveAnswer.textContent()) ?? "").slice(0, 40);
    expect(partialText.length, "substantive prose captured before the stop").toBeGreaterThanOrEqual(40);
    await stopButton.click();

    await expect(page.getByText("Response stopped.", { exact: false })).toBeVisible({ timeout: 10_000 });
    expect(((await liveAnswer.textContent()) ?? "").replace(/\s+/g, " "), "the partial answer stays visible after the stop").toContain(partialText.replace(/\s+/g, " ").slice(0, 30));
    await expect(page.locator('.turn-issue[data-tone="warning"]'), "no amber warning after an intentional stop").toHaveCount(0);
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    expect(await retry.getAttribute("data-variant"), "stopped retry is secondary, not accent").toBe("secondary");
    await settle(page, 400);
    await evidenceShot(page, testInfo, `stop-quiet-${entry.name}`);
  });

  test(`a genuine failure keeps an actionable alert and retry preserves newer drafts ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackendStub(page);
    const probe = await installFailureStream(page);
    await page.goto(`/?tab=chat&thread=fail-alert-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("failing question", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);

    const alert = page.locator('[role="alert"]').first();
    await expect(alert, "failure renders an actionable alert").toBeVisible({ timeout: 10_000 });
    await expect(alert.locator('..').locator('..')).toBeVisible();
    const retry = alert.getByRole("button", { name: "Try again" });
    await expect(retry, "failure retry is present inside the alert").toBeVisible();

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("newer draft after failure", { delay: 5 });
    await retry.click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    expect(probe.bodies()[1], "retry reposts the original question").toMatchObject({ q: "failing question" });
    expect(await composer.inputValue(), "retry preserves the newer draft").toBe("newer draft after failure");
    await expect(page.locator('[role="alert"]').first(), "the retried failure surfaces the alert again").toBeVisible({ timeout: 10_000 });
    await settle(page, 400);
    await evidenceShot(page, testInfo, `failure-alert-${entry.name}`);
  });

  test(`try again appears only on the latest stopped turn and retrying it preserves newer drafts ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackendStub(page);
    const probe = await installHeldStreams(page);
    await page.goto(`/?tab=chat&thread=stop-latest-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("question alpha", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const stopButton = page.getByRole("button", { name: "Stop response" });
    await expect(stopButton).toBeVisible();
    await stopButton.click();
    await expect(page.getByText("Response stopped.")).toHaveCount(1, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Try again" }), "the latest stopped turn offers retry").toHaveCount(1);

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("question beta", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    await expect(stopButton).toBeVisible();
    await stopButton.click();
    await expect(page.getByText("Response stopped.")).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Try again" }), "only the latest stopped turn keeps its retry — turn A stays intact").toHaveCount(1);

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("newer draft after two stops", { delay: 5 });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(3);
    expect(probe.bodies()[2], "retry reposts the latest turn's question").toMatchObject({ q: "question beta" });
    expect(await composer.inputValue(), "retry preserves the newer draft").toBe("newer draft after two stops");
    await expect(page.getByText("Response stopped.").first(), "the earlier stopped turn stays on screen untouched").toBeVisible();
  });
}
