import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-handoff-replace";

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

function handoffPayload(playerA: string, playerB: string): string {
  return JSON.stringify({
    text: `Compare ${playerA} (2026-27) vs ${playerB} (2026-27): season lines, impact and rank.`,
    source: "compare",
    createdAt: Date.now(),
    context: { kind: "compare", summary: `compare ${playerA} vs ${playerB}`, entities: { players: [{ name: playerA, season: "2026-27" }, { name: playerB, season: "2026-27" }] } },
  });
}

async function seedFirstHandoff(page: Page): Promise<void> {
  await page.addInitScript((payload: string) => {
    const marker = "dime-test-replace-seeded";
    if (window.localStorage.getItem(marker)) return;
    window.localStorage.setItem(marker, "1");
    window.sessionStorage.setItem("dime_ask_handoff_v1", payload);
  }, handoffPayload("Nikola Jokić", "Joel Embiid"));
}

async function stageHandoff(page: Page, playerA: string, playerB: string): Promise<void> {
  await page.evaluate((payload: string) => {
    window.sessionStorage.setItem("dime_ask_handoff_v1", payload);
  }, handoffPayload(playerA, playerB));
}

async function fileInputSet(page: Page): Promise<void> {
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`restaging a comparison replaces the untouched prompt, preserving user text, csv and caret ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await probeStreams(page);
    await seedFirstHandoff(page);
    const thread = `${THREAD}-${entry.name}`;
    await page.goto(`/?tab=chat&thread=${thread}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer, "A/B comparison staged").toHaveValue(/Nikola Jokić/, { timeout: 10_000 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "A/B chip staged").toBeVisible();

    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await composer.pressSequentially(" — focus on defense please", { delay: 3 });
    await fileInputSet(page);
    const caretTarget = await composer.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(el.value.length, el.value.length);
      return el.selectionStart;
    });

    await stageHandoff(page, "Stephen Curry", "Joel Embiid");
    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(back, "the prompt now carries A/C").toHaveValue(/Stephen Curry/, { timeout: 10_000 });
    expect(await back.inputValue(), "the old A/B prompt is replaced, not appended").not.toContain("Nikola Jokić");
    expect((await back.inputValue()).match(/Compare /g)?.length ?? 0, "exactly one comparison prompt").toBe(1);
    await expect(back, "user edits after the seed survive the replacement").toHaveValue(/focus on defense please/);
    await expect(page.getByText("compare Stephen Curry vs Joel Embiid"), "exactly one chip, for A/C").toBeVisible();
    await expect(page.getByText("compare Nikola Jokić"), "no A/B chip remains").toHaveCount(0);
    expect(await page.locator(".prompt-bar").first().textContent(), "csv survives the replacement").toContain("rotations.csv");
    expect(probe.count(), "restaging sends nothing").toBe(0);
    const delta = "Stephen Curry".length - "Nikola Jokić".length;
    const caretAfter = await back.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
    expect(caretAfter, "caret keeps its logical position in the user text across the replacement").toBe(caretTarget + delta);
    await settle(page, 300);
    await evidenceShot(page, testInfo, `handoff-replaced-${entry.name}`);

    await stageHandoff(page, "Stephen Curry", "Joel Embiid");
    await page.reload();
    const again = page.getByRole("textbox", { name: "Message Dime" });
    await expect(again).toBeVisible({ timeout: 15_000 });
    await expect(again).toHaveValue(/Stephen Curry/, { timeout: 10_000 });
    expect((await again.inputValue()).match(/Compare /g)?.length ?? 0, "repeating the same staging stays idempotent").toBe(1);

    await page.reload();
    const onceMore = page.getByRole("textbox", { name: "Message Dime" });
    await expect(onceMore).toBeVisible({ timeout: 15_000 });
    await expect(onceMore, "the replaced prompt survives a plain reload").toHaveValue(/Stephen Curry/, { timeout: 10_000 });
    expect((await onceMore.inputValue()).match(/Compare /g)?.length ?? 0, "still exactly one prompt after reload").toBe(1);
    await expect(page.getByText("compare Stephen Curry vs Joel Embiid"), "exactly one chip after reload").toBeVisible();

    await onceMore.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    const sent = probe.bodies()[0] as { q?: string; context?: { entities?: { players?: { name?: string }[]; user_files?: { name?: string }[] } } };
    const names = (sent.context?.entities?.players ?? []).map(player => player.name);
    expect(names, "only A/C players ride the explicit send").toEqual(["Stephen Curry", "Joel Embiid"]);
    expect(sent.q, "the sent text carries no A/B remnant").not.toContain("Nikola Jokić");
    expect((sent.context?.entities?.user_files ?? []).some(file => file.name === "rotations.csv"), "csv rides the send").toBe(true);
  });

  test(`restaging after editing inside the seed appends instead of replacing ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    await probeStreams(page);
    await seedFirstHandoff(page);
    const thread = `${THREAD}-edited-${entry.name}`;
    await page.goto(`/?tab=chat&thread=${thread}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(composer).toHaveValue(/Nikola Jokić/, { timeout: 10_000 });

    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
    await composer.pressSequentially("EDIT", { delay: 5 });
    await expect(page.getByText("compare Nikola Jokić vs Joel Embiid"), "editing inside the seed invalidates the chip").toHaveCount(0, { timeout: 10_000 });

    await stageHandoff(page, "Stephen Curry", "Joel Embiid");
    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(back).toHaveValue(/Stephen Curry/, { timeout: 10_000 });
    const value = await back.inputValue();
    expect(value, "the user-edited text is preserved as their own").toContain("EDIT");
    expect(value, "the edited seed text stays as user content").toContain("Nikola Jokić");
    expect(value, "the new comparison appends after the user content").toContain("Stephen Curry");
    expect(value.indexOf("Nikola Jokić") < value.indexOf("Stephen Curry"), "the new prompt lands after the preserved text").toBe(true);
  });
}
