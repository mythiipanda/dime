import { expect, installBackendStub, installTheme, test } from "../../support/harness";

async function seedComposerState(page: import("playwright/test").Page, thread: string, draft: string, caret: number): Promise<void> {
  await page.evaluate(({ thread: id, text, pos }) => {
    window.localStorage.setItem(`dime.chat-draft:${id}`, text);
    window.localStorage.setItem(`dime.chat-continuity:${id}`, JSON.stringify({ caret: { start: pos, end: pos } }));
  }, { thread, text: draft, pos: caret });
}

test("compare send-to-ask stages an editable draft in the active chat and never auto-sends", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=compare");
  const example = page.getByRole("button", { name: /compare .+ vs .+/i }).first();
  await expect(example).toBeVisible({ timeout: 15_000 });
  await example.click();
  const send = page.getByRole("button", { name: /send to ask/i }).first();
  await expect(send).toBeVisible({ timeout: 15_000 });
  await send.click();
  await expect(page).toHaveURL(/tab=chat|\/ask/, { timeout: 15_000 });
  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await expect(composer).toHaveValue(/^Compare .+ vs .+/, { timeout: 15_000 });
  await expect(composer).toBeFocused();
  const caret = await composer.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd, length: element.value.length }));
  expect(caret.start).toBe(caret.length);
  expect(caret.end).toBe(caret.length);
  await page.waitForTimeout(2_000);
  expect(await composer.inputValue()).toMatch(/^Compare .+ vs .+/);
  const chip = page.getByRole("button", { name: /remove the staged handoff/i });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(composer).toHaveValue("");
  await expect(page.locator(".composer-context")).toHaveCount(0);
});

test("the handoff appends to an existing draft and preserves the caret inside the user's own text", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=chat");
  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1_000);
  const thread = new URL(page.url()).searchParams.get("thread") ?? "";
  expect(thread).not.toBe("");
  const userDraft = "Celtics cap space question typed by the user";
  await seedComposerState(page, thread, userDraft, 8);
  await page.reload();
  await expect(page.locator("textarea").first()).toHaveValue(userDraft, { timeout: 15_000 });
  await page.getByRole("button", { name: "Compare", exact: true }).first().click();
  const example = page.getByRole("button", { name: /compare .+ vs .+/i }).first();
  await expect(example).toBeVisible({ timeout: 15_000 });
  await example.click();
  const send = page.getByRole("button", { name: /send to ask/i }).first();
  await expect(send).toBeVisible({ timeout: 15_000 });
  await send.click();
  await expect(page).toHaveURL(/tab=chat|\/ask/, { timeout: 15_000 });
  const merged = page.locator("textarea").first();
  await expect(merged).toHaveValue(/^Celtics cap space question typed by the user\n\nCompare /, { timeout: 15_000 });
  const caret = await merged.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd }));
  expect(caret.start).toBe(8);
  expect(caret.end).toBe(8);
  await expect(merged).toBeFocused();
});
