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

async function gateFirstStream(page: Page): Promise<{ release: () => void }> {
  const state = { release: () => {} };
  await page.route("**/api/v2/chat/stream**", async route => {
    await new Promise<void>(resolve => { state.release = () => resolve(); });
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: tool_call\ndata: ${JSON.stringify({ name: "sql_exec", event_id: "r:1" })}\n\nevent: tool_result\ndata: ${JSON.stringify({ name: "sql_exec", event_id: "r:1", status: "ok", rows: 8, ms: 310 })}\n\nevent: final_answer\ndata: ${JSON.stringify({ text: "replay answer" })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { release: () => state.release() };
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`one progress line while streaming, collapsed on success, composer unmoved ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=progress-line-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await composer.pressSequentially("how is the league scoring", { delay: 5 });
    await composer.press("Enter");

    const line = page.locator(".tool-chips [aria-expanded]").first();
    await expect(line, "one progress line renders while streaming").toBeVisible({ timeout: 10_000 });
    await expect(line).toContainText("Working");
    await expect(line, "no duplicate Running status on the line").not.toContainText("Running");
    await expect(line, "details collapsed — no placeholder card").toHaveAttribute("aria-expanded", "false");
    const placeholderBox = await page.locator(".tool-chips-empty").evaluate(el => {
      const disclosure = el.closest("[aria-hidden]");
      const rect = disclosure?.getBoundingClientRect();
      return { ariaHidden: disclosure?.getAttribute("aria-hidden"), height: rect?.height ?? -1 };
    });
    expect(placeholderBox.ariaHidden, "placeholder card disclosure is aria-hidden").toBe("true");
    expect(placeholderBox.height, "placeholder card clips to zero height").toBe(0);
    const count = await page.locator(".tool-chips [aria-expanded]").count();
    expect(count, "exactly one progress line").toBe(1);
    const composerYBefore = await composer.evaluate(el => el.getBoundingClientRect().y);

    await line.click();
    await expect(line, "tap expands for details").toHaveAttribute("aria-expanded", "true");
    await evidenceShot(page, testInfo, `progress-line-working-${entry.name}`);
    expect(await composer.evaluate(el => el.getBoundingClientRect().y), "composer does not move when details expand").toBe(composerYBefore);
    await line.click();
    await expect(line).toHaveAttribute("aria-expanded", "false");
    expect(await composer.evaluate(el => el.getBoundingClientRect().y), "composer does not move when details collapse").toBe(composerYBefore);

    await probe.release();
    await settle(page);
    await expect(line, "success collapses to one line").toHaveAttribute("aria-expanded", "false", { timeout: 10_000 });
    await expect(line).toContainText("Made 1 data lookup");
    const composerYDone = await composer.evaluate(el => el.getBoundingClientRect().y);
    expect(composerYDone, "composer does not move after the answer lands").toBe(composerYBefore);
    await evidenceShot(page, testInfo, `progress-line-complete-${entry.name}`);
  });
}
