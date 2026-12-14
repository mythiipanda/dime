import { test, expect, installTheme, settle } from "../../support/harness";
import type { Page } from "playwright/test";

const filler = "The rotation leaned on the top eight through this stretch, with the bench mob holding serve in second quarters. ";
const longAnswer = Array.from({ length: 12 }, () => filler).join("\n\n");
const RUNS = [
  { question: "How did Boston close the season in 2024-25?", answer: "## Boston close\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:00:00Z" },
  { question: "Which lineups drove Miami's halfcourt defense?", answer: "## Miami defense\n\n" + longAnswer, tables: [], suggestions: [], created_at: "2026-12-12T09:05:00Z" },
];

async function installEditBackend(page: Page): Promise<{ streamBodies: () => string[] }> {
  const bodies: string[] = [];
  await page.route("**/api/v2/chat/stream**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "text/event-stream", headers: { "access-control-allow-origin": "*" }, body: "event: graph_end\ndata: {}\n\n" });
  });
  await page.route("**/api/**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: "edit-mid", title: "Boston close and Miami defense", updated: "2026-12-12T10:10:00Z", turns: 2 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : /^\/api\/threads\/edit-mid\/runs$/.test(url.pathname)
          ? { runs: RUNS }
          : url.pathname.endsWith("/api/uploads") || url.pathname.includes("upload")
            ? { ok: true, id: "upload-1" }
            : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  return { streamBodies: () => bodies };
}

const DRAFT = "compare the biggest contracts instead";
const SEL: [number, number] = [8, 11];
const REPLACED = "compare those biggest contracts instead";

for (const entry of [{ name: "320", width: 320, height: 700 }, { name: "390", width: 390, height: 844 }, { name: "640", width: 640, height: 800 }, { name: "1440", width: 1440, height: 900 }]) {
  for (const method of ["tap", "escape"] as const) {
    test(`cancel restores the parked draft selection ${entry.name} ${method}`, async ({ page }) => {
      await page.setViewportSize({ width: entry.width, height: entry.height });
      await installTheme(page, "dark");
      const backend = await installEditBackend(page);
      await page.goto("/?tab=chat&thread=edit-mid");
      const composer = page.getByRole("textbox", { name: "Message Dime" });
      await expect(composer).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("How did Boston close the season in 2024-25?").first(), "the older question renders mid-thread").toBeVisible({ timeout: 15_000 });
      await settle(page, 400);

      const transcript = page.locator(".conversation").first();
      await transcript.evaluate(el => { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 120); });

      const attach = page.locator('input[type="file"]').first();
      await attach.setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,minutes\nJayson Tatum,36\n") });

      await composer.click();
      await composer.pressSequentially(DRAFT, { delay: 3 });
      await composer.evaluate((el, range) => {
        (el as HTMLTextAreaElement).setSelectionRange(range[0], range[1]);
      }, SEL);
      expect(await composer.evaluate(el => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd]), "the word is selected before editing").toEqual(SEL);

      const olderTurn = page.locator(".user-turn-wrap").first();
      await olderTurn.hover();
      await page.waitForTimeout(200);
      const scrollBefore = await transcript.evaluate(el => el.scrollTop);
      await olderTurn.locator('button[aria-label="Edit question"]').click();
      await expect(composer, "editing loads the question into the composer").toHaveValue(RUNS[0].question);
      await expect(page.getByText("Editing question"), "the editing banner appears").toBeVisible();

      if (method === "tap") {
        const cancel = page.getByRole("button", { name: "Cancel", exact: true });
        const box = await cancel.boundingBox();
        expect(box && box.height, "the cancel target is easy to tap").toBeGreaterThanOrEqual(entry.width < 760 ? 40 : 20);
        await cancel.click();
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
      await expect(page.getByText("rotations.csv").first(), "the attachment survives the cancelled edit").toBeVisible();
      expect(backend.streamBodies().length, "cancelling and typing never sends").toBe(0);
      await page.waitForTimeout(800);
      const scrollAfter = await transcript.evaluate(el => el.scrollTop);
      expect(Math.abs(scrollAfter - scrollBefore), "the reading position never moves").toBeLessThanOrEqual(2);
    });
  }
}
