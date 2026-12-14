import { test, expect, installTheme, settle } from "../../support/harness";
import type { Page } from "playwright/test";

test.use({ hasTouch: true });

const filler = "The rotation leaned on the top eight through this stretch, with the bench mob holding serve in second quarters. ";
const longAnswer = Array.from({ length: 12 }, () => filler).join("\n\n");
const RUNS = [
  { question: "How did Boston close the season in 2024-25?", answer: "## Boston close\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:00:00Z" },
  { question: "Which lineups drove Miami's halfcourt defense?", answer: "## Miami defense\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:05:00Z" },
  { question: "Who closed games for Denver after the deadline?", answer: "## Denver closers\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:10:00Z" },
];
const MIDDLE = RUNS[1].question;

async function installEditBackend(page: Page): Promise<{ streamBodies: () => string[] }> {
  const bodies: string[] = [];
  await page.route("**/api/**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: "edit-mid", title: "Boston close and Miami defense", updated: "2026-12-12T10:10:00Z", turns: 3 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : /^\/api\/threads\/edit-mid\/runs$/.test(url.pathname)
          ? { runs: RUNS }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.route("**/api/v2/chat/stream**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "text/event-stream", headers: { "access-control-allow-origin": "*" }, body: "event: graph_end\ndata: {}\n\n" });
  });
  return { streamBodies: () => bodies };
}

const DRAFT = "compare the biggest contracts instead";
const SEL: [number, number] = [8, 11];
const REPLACED = "compare those biggest contracts instead";

for (const entry of [
  { name: "320", width: 320, height: 700, touch: true },
  { name: "390", width: 390, height: 844, touch: true },
  { name: "640", width: 640, height: 800, touch: true },
  { name: "1440", width: 1440, height: 900, touch: false },
]) {
  for (const method of (entry.touch ? ["tap", "escape"] as const : ["escape", "tap"] as const)) {
    test(`cancel restores the parked draft selection ${entry.name} ${method}`, async ({ page, hasTouch }) => {
      if (method === "tap" && entry.touch) test.skip(!hasTouch, "touch-only");
      await page.setViewportSize({ width: entry.width, height: entry.height });
      await installTheme(page, "dark");
      const backend = await installEditBackend(page);
      await page.goto("/?tab=chat&thread=edit-mid");
      const composer = page.getByRole("textbox", { name: "Message Dime" });
      await expect(composer).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(MIDDLE).first(), "the middle question renders mid-thread").toBeVisible({ timeout: 15_000 });
      await settle(page, 400);

      const transcript = page.locator(".conversation").first();
      await transcript.evaluate(el => { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 120); });

      await composer.click();
      await composer.pressSequentially(DRAFT, { delay: 3 });
      await composer.evaluate((el, range) => {
        (el as HTMLTextAreaElement).setSelectionRange(range[0], range[1]);
      }, SEL);
      expect(await composer.evaluate(el => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd]), "the word is selected before editing").toEqual(SEL);

      const middleTurn = page.locator(".user-turn-wrap").nth(1);
      await middleTurn.hover();
      await page.waitForTimeout(200);
      const scrollBefore = await transcript.evaluate(el => el.scrollTop);
      await middleTurn.locator('button[aria-label="Edit question"]').click();
      await expect(composer, "editing loads the question into the composer").toHaveValue(MIDDLE);
      await expect(page.getByText("Editing question"), "the editing banner appears").toBeVisible();

      if (method === "tap") {
        const cancel = page.getByRole("button", { name: "Cancel", exact: true });
        const box = await cancel.boundingBox();
        expect(box && box.height, "the cancel target is easy to tap").toBeGreaterThanOrEqual(entry.width < 760 ? 40 : 20);
        if (entry.touch) await cancel.tap();
        else await cancel.click();
      } else {
        await composer.press("Escape");
      }

      await expect(composer, "cancel restores the parked draft").toHaveValue(DRAFT);
      await expect(page.getByText("Editing question"), "the editing banner clears").toHaveCount(0);
      await expect.poll(async () => composer.evaluate(el => {
        const input = el as HTMLTextAreaElement;
        return document.activeElement === input ? [input.selectionStart, input.selectionEnd] : null;
      }), "the parked selection survives cancel").toEqual(SEL);

      await composer.pressSequentially("those", { delay: 3 });
      await expect(composer, "the next keystroke replaces only the selected word").toHaveValue(REPLACED);
      expect(backend.streamBodies().length, "cancelling and typing never sends").toBe(0);
      const scrollAfter = await transcript.evaluate(el => el.scrollTop);
      expect(Math.abs(scrollAfter - scrollBefore), "the reading position never moves").toBeLessThanOrEqual(2);

      const preWheel = await transcript.evaluate(el => el.scrollTop);
      const box = await transcript.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 225);
      await page.waitForTimeout(150);
      const wheeled = await transcript.evaluate(el => el.scrollTop);
      expect(wheeled - preWheel, "the wheel scroll reaches the transcript").toBeGreaterThan(100);
      await page.waitForTimeout(900);
      const afterWheel = await transcript.evaluate(el => el.scrollTop);
      expect(Math.abs(afterWheel - wheeled), "a wheel scroll after cancel never snaps back").toBeLessThanOrEqual(2);
    });
  }
}

test("a long draft keeps its textarea scroll and selection through escape-cancel 390px", async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "touch-only");
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  await installEditBackend(page);
  await page.goto("/?tab=chat&thread=edit-mid");
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(MIDDLE).first()).toBeVisible({ timeout: 15_000 });
  await settle(page, 400);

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

  const middleTurn = page.locator(".user-turn-wrap").nth(1);
  await middleTurn.hover();
  await middleTurn.locator('button[aria-label="Edit question"]').click();
  await expect(composer).toHaveValue(MIDDLE);
  await composer.press("Escape");
  await expect(composer, "escape restores the long draft").toHaveValue(longDraft);
  await expect.poll(async () => composer.evaluate(el => {
    const input = el as HTMLTextAreaElement;
    return document.activeElement === input ? [input.selectionStart, input.selectionEnd] : null;
  }), "the long-draft selection survives").toEqual(sel);
  await expect.poll(async () => composer.evaluate(el => (el as HTMLTextAreaElement).scrollTop), "the textarea scroll offset survives").toBeGreaterThan(100);

  const before = await composer.evaluate(el => (el as HTMLTextAreaElement).value);
  await composer.pressSequentially("those", { delay: 3 });
  const after = await composer.evaluate(el => (el as HTMLTextAreaElement).value);
  expect(after.length, "the keystroke replaces the selection").toBe(before.length - (sel[1] - sel[0]) + 5);
  expect(after.slice(sel[0], sel[0] + 5)).toBe("those");
});
