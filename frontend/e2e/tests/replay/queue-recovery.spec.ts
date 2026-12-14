import type { Page } from "playwright/test";
import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

const THREAD = "thread-queue-recovery";

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: THREAD, title: "Cap talk", updated: "2026-12-12T10:10:00Z", turns: 2 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

type StreamProbe = { count: () => number; bodies: () => Record<string, unknown>[] };

async function holdFirstStream(page: Page): Promise<StreamProbe> {
  const state = { count: 0, bodies: [] as Record<string, unknown>[] };
  await page.route("**/api/v2/chat/stream**", async route => {
    state.count += 1;
    const mine = state.count;
    try {
      state.bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    } catch {
      state.bodies.push({});
    }
    if (mine === 1) {
      await new Promise<void>(() => {});
    }
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: final_answer\ndata: ${JSON.stringify({ text: "replay answer" })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { count: () => state.count, bodies: () => state.bodies };
}

async function fileInputSet(page: Page): Promise<void> {
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nalpha,12") });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`a queued message survives reload, restores paused and sends once ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await holdFirstStream(page);
    await page.goto(`/?tab=chat&thread=${THREAD}-reload-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("first question while idle", { delay: 5 });
    await composer.press("Enter");
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);

    await fileInputSet(page);
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("queued comparison follow-up", { delay: 5 });
    await composer.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "queued message staged").toBeVisible();
    expect(probe.count(), "queueing fires no outgoing request").toBe(1);

    await page.reload();
    const back = page.getByRole("textbox", { name: "Message Dime" });
    await expect(back).toBeVisible({ timeout: 15_000 });
    const sendNow = page.getByRole("button", { name: "Send queued message now" });
    await expect(sendNow, "the queued message restores paused after reload").toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "paused restore keeps its cancel control").toBeVisible();
    expect(probe.count(), "restoring fires no outgoing request").toBe(1);
    await expect(back, "the composer itself is untouched by the restore").toHaveValue("");
    await settle(page, 300);
    await evidenceShot(page, testInfo, `queue-recovered-${entry.name}`);

    await expect(back).toBeEditable({ timeout: 15_000 });
    await back.pressSequentially("a newer draft typed after reload", { delay: 5 });
    await sendNow.click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(2);
    await settle(page, 400);
    expect(probe.count(), "send now posts exactly once").toBe(2);
    const sent = probe.bodies()[1] as { q?: string; context?: { entities?: { user_files?: { name?: string; content?: string }[] } } };
    expect(sent.q, "the recovered message text survives").toBe("queued comparison follow-up");
    const files = sent.context?.entities?.user_files ?? [];
    expect(files.some(file => String(file.content ?? "").includes("alpha,12")), "the csv survives the reload").toBe(true);
    expect(files.some(file => file.name === "rotations.csv"), "the csv name survives the reload").toBe(true);
    await expect(back, "the newer draft is never overwritten").toHaveValue("a newer draft typed after reload");
  });

  test(`a recovered comparison queue restores only in its original chat, sends once, and cancels cleanly ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await holdFirstStream(page);
    const seedKey = `${THREAD}-switch-${entry.name}`;
    await page.addInitScript((args: { key: string }) => {
      const text = "how does this comparison hold up?";
      const bundle = {
        queuedMessage: {
          text,
          paused: true,
          seed: { start: 0, end: text.length, text },
          context: {
            kind: "compare",
            summary: "Staged comparison: Example A vs Example B",
            entities: {
              players: ["Example A", "Example B"],
              user_files: [{ id: "f1", name: "rotations.csv", content: "player,minutes\nalpha,12", truncated: false }],
            },
          },
        },
      };
      window.localStorage.setItem(`dime.chat-continuity:${args.key}`, JSON.stringify(bundle));
      window.localStorage.setItem(`dime.chat-continuity:${args.key}-cancel`, JSON.stringify(bundle));
    }, { key: seedKey });

    await page.goto(`/?tab=chat&thread=${seedKey}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    const sendNow = page.getByRole("button", { name: "Send queued message now" });
    await expect(sendNow, "the queued comparison restores paused in its own chat").toBeVisible({ timeout: 10_000 });
    expect(probe.count(), "restoring fires no request").toBe(0);

    await page.goto(`/?tab=chat&thread=${seedKey}-other`);
    const otherComposer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(otherComposer).toBeVisible({ timeout: 15_000 });
    await settle(page, 500);
    await expect(page.getByRole("button", { name: "Send queued message now" }), "no queued message leaks into another chat").toHaveCount(0);

    await page.goto(`/?tab=chat&thread=${seedKey}`);
    const backComposer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(backComposer).toBeVisible({ timeout: 15_000 });
    const sendNowBack = page.getByRole("button", { name: "Send queued message now" });
    await expect(sendNowBack, "the queue is still there back in its own chat").toBeVisible({ timeout: 10_000 });
    await settle(page, 300);
    await evidenceShot(page, testInfo, `queue-recovered-comparison-${entry.name}`);

    await sendNowBack.click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    await settle(page, 400);
    expect(probe.count(), "send now posts exactly once").toBe(1);
    const sent = probe.bodies()[0] as { q?: string; context?: { kind?: string; entities?: { players?: string[]; user_files?: { name?: string }[] } } };
    expect(sent.q, "the recovered comparison text posts").toBe("how does this comparison hold up?");
    expect(sent.context?.entities?.players ?? [], "the comparison players survive the reload").toEqual(["Example A", "Example B"]);
    expect((sent.context?.entities?.user_files ?? []).some(file => file.name === "rotations.csv"), "the csv survives the reload").toBe(true);

    await page.goto(`/?tab=chat&thread=${seedKey}-cancel`);
    const cancelComposer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(cancelComposer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "cancel thread restores its queue").toBeVisible({ timeout: 10_000 });

    await expect(cancelComposer).toBeEditable({ timeout: 15_000 });
    await cancelComposer.pressSequentially("newer typing in the composer", { delay: 5 });
    await page.getByRole("button", { name: "Cancel queued message" }).click();
    await expect(cancelComposer, "cancel never overwrites newer typing").toHaveValue("newer typing in the composer");
    expect(probe.count(), "cancelling sends nothing").toBe(1);
  });


  test(`send now stays gated until history finishes loading ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    let releaseHistory = () => {};
    const historyGate = new Promise<void>(resolve => { releaseHistory = () => resolve(); });
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
      if (runsMatch) await historyGate;
      const body = url.pathname === "/api/threads"
        ? { threads: [] }
        : url.pathname === "/api/models"
          ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
          : runsMatch
            ? { runs: [{ question: "earlier question in history", answer: "earlier answer in history", tables: [], suggestions: [], created_at: "2026-12-12T10:00:00Z" }] }
            : { ok: true };
      await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    });
    const probe = await holdFirstStream(page);
    const key = `${THREAD}-gated-${entry.name}`;
    await page.addInitScript((args: { key: string }) => {
      window.localStorage.setItem(`dime.chat-continuity:${args.key}`, JSON.stringify({
        queuedMessage: { text: "paused recovered follow-up", paused: true },
      }));
    }, { key });
    await page.goto(`/?tab=chat&thread=${key}`);

    const sendNow = page.getByRole("button", { name: "Send queued message now" });
    await expect(sendNow, "the paused queue restores even while history loads").toBeVisible({ timeout: 15_000 });
    await expect(sendNow, "send now is disabled while history loads").toBeDisabled();
    await settle(page, 600);
    expect(probe.count(), "zero early posts while history is loading").toBe(0);

    releaseHistory();
    await expect(page.getByText("earlier answer in history"), "history finishes loading").toBeVisible({ timeout: 10_000 });
    await expect(sendNow, "send now enables once history is ready").toBeEnabled({ timeout: 10_000 });
    await sendNow.click();
    await expect.poll(() => probe.count(), { timeout: 10_000 }).toBe(1);
    await settle(page, 400);
    expect(probe.count(), "exactly one explicit send").toBe(1);
    const sent = probe.bodies()[0] as { q?: string };
    expect(sent.q, "the recovered queue posts its text").toBe("paused recovered follow-up");
    await expect(page.getByText("earlier question in history").first(), "the history question is retained").toBeVisible();
    await expect(page.getByText("earlier answer in history").first(), "the history answer is retained").toBeVisible();
  });

  test(`cancelling a recovered queue into an empty composer restores text, csv and comparison ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await holdFirstStream(page);
    const key = `${THREAD}-empty-cancel-${entry.name}`;
    await page.addInitScript((args: { key: string }) => {
      const text = "how does this comparison hold up?";
      window.localStorage.setItem(`dime.chat-continuity:${args.key}`, JSON.stringify({
        queuedMessage: {
          text,
          paused: true,
          seed: { start: 0, end: text.length, text },
          context: {
            kind: "compare",
            summary: "Staged comparison: Example A vs Example B",
            entities: {
              players: ["Example A", "Example B"],
              user_files: [{ id: "f1", name: "rotations.csv", content: "player,minutes\nalpha,12", truncated: false }],
            },
          },
        },
      }));
    }, { key });
    await page.goto(`/?tab=chat&thread=${key}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Cancel queued message" }), "the queue restores paused").toBeVisible({ timeout: 10_000 });
    expect(probe.count(), "restoring fires no request").toBe(0);

    await page.getByRole("button", { name: "Cancel queued message" }).click();
    await expect(composer, "cancel into an empty composer restores the queued text").toHaveValue(/comparison hold up/, { timeout: 10_000 });
    await expect(page.getByText("Staged comparison"), "cancel restores the comparison chip").toBeVisible();
    expect(await page.locator(".prompt-bar").first().textContent(), "cancel restores the csv attachment").toContain("rotations.csv");
    expect(probe.count(), "the cancelled queue never posts").toBe(0);
  });
}
