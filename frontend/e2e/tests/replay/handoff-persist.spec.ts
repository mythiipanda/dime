import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-handoff-persist";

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

async function probeStreams(page: Page): Promise<{ count: () => number }> {
  const state = { count: 0 };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: final_answer\ndata: {"text":"x"}\n\nevent: graph_end\ndata: {}\n\n` });
  });
  return { count: () => state.count };
}

async function seedHandoffOnce(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const marker = "dime-test-handoff-seeded";
    if (window.localStorage.getItem(marker)) return;
    window.localStorage.setItem(marker, "1");
    window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({
      text: "how does this comparison hold up?",
      source: "compare",
      createdAt: Date.now(),
      context: { kind: "compare", summary: "Staged comparison: Example A vs Example B", entities: { players: ["Example A", "Example B"] } },
    }));
  });
}

async function fileInputSet(page: Page): Promise<void> {
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`an unsent comparison survives reload in its own chat only, and player edits clear stale metadata ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedHandoffOnce(page);
    const thread = `${THREAD}-reload-${entry.name}`;
    await page.goto(`/?tab=chat&thread=${thread}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer, "handoff comparison text staged").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.getByText("Staged comparison"), "comparison chip staged").toBeVisible();
    await fileInputSet(page);
    await expect(page.locator(".prompt-bar").first(), "csv staged").toContainText("rotations.csv");

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(back, "draft text survives reload").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.getByText("Staged comparison"), "comparison chip survives reload").toBeVisible({ timeout: 10_000 });
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives reload").toContain("rotations.csv");
    expect(probe.count(), "restoring sends nothing").toBe(0);
    await settle(page, 300);
    await evidenceShot(page, testInfo, `handoff-restored-${entry.name}`);

    await page.goto(`/?tab=chat&thread=${thread}-sibling`);
    const sibling = page.getByRole("textbox", { name: "Message Dime" });
    await expect(sibling).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);
    await expect(page.getByText("Staged comparison"), "no spillover into a sibling chat").toHaveCount(0);

    await page.goto(`/?tab=chat&thread=${thread}`);
    const returned = page.getByRole("textbox", { name: "Message Dime" });
    await expect(returned).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Staged comparison"), "chip still intact back in its own chat").toBeVisible({ timeout: 10_000 });

    await returned.click();
    await returned.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
    await returned.pressSequentially("EDIT", { delay: 5 });
    await expect(page.getByText("Staged comparison"), "editing inside the seed range clears the stale metadata").toHaveCount(0, { timeout: 10_000 });
    expect(probe.count(), "editing sends nothing").toBe(0);
  });

  test(`removing a restored comparison chip keeps user text and csv intact ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedHandoffOnce(page);
    const thread = `${THREAD}-dismiss-${entry.name}`;
    await page.goto(`/?tab=chat&thread=${thread}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer).toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await composer.pressSequentially(" plus my own words", { delay: 5 });
    await fileInputSet(page);

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Staged comparison"), "chip restored after reload").toBeVisible({ timeout: 10_000 });

    const chip = page.locator(".composer-context-chip").first();
    await chip.getByRole("button").first().click();
    await expect(page.getByText("Staged comparison"), "chip dismissed").toHaveCount(0);
    await expect(back, "user text survives the chip removal").toHaveValue(/plus my own words/);
    expect(await back.inputValue(), "the comparison text itself is removed with the chip").not.toContain("comparison hold up");
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives the chip removal").toContain("rotations.csv");
    expect(probe.count(), "dismissing sends nothing").toBe(0);
  });
}
