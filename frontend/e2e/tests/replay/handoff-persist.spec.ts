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

async function probeStreams(page: Page): Promise<{ count: () => number; bodies: () => Record<string, unknown>[] }> {
  const state = { count: 0, bodies: [] as Record<string, unknown>[] };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    try {
      state.bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    } catch {
      state.bodies.push({});
    }
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: final_answer\ndata: {"text":"x"}\n\nevent: graph_end\ndata: {}\n\n` });
  });
  return { count: () => state.count, bodies: () => state.bodies };
}

async function seedHandoffOnce(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const marker = "dime-test-handoff-seeded";
    if (window.localStorage.getItem(marker)) return;
    window.localStorage.setItem(marker, "1");
    window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({
      text: "Compare Nikola Jokić (2026-27) vs Joel Embiid (2026-27): season lines, impact and rank.",
      source: "compare",
      createdAt: Date.now(),
      context: { kind: "compare", summary: "compare Nikola Jokić vs Joel Embiid", entities: { players: [{ name: "Nikola Jokić", season: "2026-27" }, { name: "Joel Embiid", season: "2026-27" }] } },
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
    await expect(composer, "handoff comparison text staged").toHaveValue(/Nikola Jokić/, { timeout: 10_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "comparison chip staged").toBeVisible();
    await fileInputSet(page);
    await expect(page.locator(".prompt-bar").first(), "csv staged").toContainText("rotations.csv");

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(back, "draft text survives reload").toHaveValue(/Nikola Jokić/, { timeout: 10_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "comparison chip survives reload").toBeVisible({ timeout: 10_000 });
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives reload").toContain("rotations.csv");
    expect(probe.count(), "restoring sends nothing").toBe(0);
    await settle(page, 300);
    await evidenceShot(page, testInfo, `handoff-restored-${entry.name}`);

    await page.goto(`/?tab=chat&thread=${thread}-sibling`);
    const sibling = page.getByRole("textbox", { name: "Message Dime" });
    await expect(sibling).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "no spillover into a sibling chat").toHaveCount(0);

    await page.goto(`/?tab=chat&thread=${thread}`);
    const returned = page.getByRole("textbox", { name: "Message Dime" });
    await expect(returned).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "chip still intact back in its own chat").toBeVisible({ timeout: 10_000 });

    await returned.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("Nikola Jokić");
      el.focus();
      el.setSelectionRange(at, at + "Nikola Jokić".length);
    });
    await expect(returned).toBeEditable({ timeout: 15_000 });
    await returned.pressSequentially("Victor Wembanyama", { delay: 5 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "editing a player inside the seed clears the stale metadata").toHaveCount(0, { timeout: 10_000 });
    expect(probe.count(), "editing sends nothing").toBe(0);

    await returned.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const sent = probe.bodies()[0] as { q?: string; context?: { entities?: { players?: { name?: string }[]; user_files?: { name?: string }[] } } };
    expect(sent.q, "the edited question text posts verbatim").toContain("Victor Wembanyama");
    expect(sent.context?.entities?.players?.length ?? 0, "the stale A/B player metadata is dropped from the send").toBe(0);
    expect((sent.context?.entities?.user_files ?? []).some(file => file.name === "rotations.csv"), "the csv still rides the send").toBe(true);
  });


  test(`a stored off-by-one seed range drops the comparison but preserves text and csv ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    const key = `${THREAD}-stale-seed-${entry.name}`;
    const seedText = "Compare Nikola Jokić (2026-27) vs Joel Embiid (2026-27): season lines, impact and rank.";
    const draftText = `my own lead-in\n\n${seedText}`;
    await page.addInitScript((args: { key: string; seedText: string; draftText: string }) => {
      window.localStorage.setItem(`dime.chat-draft:${args.key}`, args.draftText);
      window.localStorage.setItem(`dime.chat-continuity:${args.key}`, JSON.stringify({
        attachments: [{ id: "f1", name: "rotations.csv", content: "player,minutes\nalpha,12", truncated: false }],
        stagedContext: {
          context: { kind: "compare", summary: "compare Nikola Jokić vs Joel Embiid", entities: { players: [{ name: "Nikola Jokić", season: "2026-27" }, { name: "Joel Embiid", season: "2026-27" }] } },
          seed: { start: "my own lead-in".length + 3, end: "my own lead-in".length + 3 + args.seedText.length, text: args.seedText },
        },
      }));
    }, { key, seedText, draftText });
    await page.goto(`/?tab=chat&thread=${key}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer, "the draft text itself survives").toHaveValue(draftText, { timeout: 10_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "the stale comparison chip is dropped").toHaveCount(0);
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives").toContain("rotations.csv");

    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const sent = probe.bodies()[0] as { q?: string; context?: { entities?: { players?: unknown[]; user_files?: { name?: string }[] } } };
    expect(sent.q, "the question text posts verbatim").toContain("Nikola Jokić");
    expect(sent.context?.entities?.players?.length ?? 0, "no stale players metadata rides the send").toBe(0);
    expect((sent.context?.entities?.user_files ?? []).some(file => file.name === "rotations.csv"), "the csv rides the send").toBe(true);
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
    await expect(composer).toHaveValue(/Nikola Jokić/, { timeout: 10_000 });
    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially(" plus my own words", { delay: 5 });
    await fileInputSet(page);

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "chip restored after reload").toBeVisible({ timeout: 10_000 });

    const chip = page.locator(".composer-context-chip").first();
    await chip.getByRole("button").first().click();
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "chip dismissed").toHaveCount(0);
    await expect(back, "user text survives the chip removal").toHaveValue(/plus my own words/);
    expect(await back.inputValue(), "the comparison text itself is removed with the chip").not.toContain("Nikola Jokić");
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives the chip removal").toContain("rotations.csv");
    expect(probe.count(), "dismissing sends nothing").toBe(0);
  });
}
