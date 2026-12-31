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
  await page.goto("/compare");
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
  const chip = page.getByRole("button", { name: "Remove context from draft", exact: true });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(composer).toHaveValue("");
  await expect(page.locator(".composer-context")).toHaveCount(0);
});

test("the handoff appends to an existing draft and preserves the caret inside the user's own text", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/ask");
  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1_000);
  const thread = new URL(page.url()).searchParams.get("thread") ?? "";
  expect(thread).not.toBe("");
  const userDraft = "Celtics cap space question typed by the user";
  await seedComposerState(page, thread, userDraft, 8);
  await page.reload();
  await expect(page.locator("textarea").first()).toHaveValue(userDraft, { timeout: 15_000 });
  await page.getByRole("button", { name: "Tools", exact: true }).click();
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

test("the payroll example opens Boston and Compare in the same conversation without a model", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await page.route("**/api/models", route => route.fulfill({
    json: { models: [], available: {} },
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/ask");
  const example = page.getByRole("article", { name: "Boston payroll example" });
  await expect(example).toBeVisible();
  const estimate = example.locator('[aria-live="polite"]');
  const options = example.getByRole("checkbox", { name: /include all three team options/i });
  await expect(estimate).toContainText("$9.5M below");
  await options.check();
  await expect(estimate).toContainText("$1.7M below");
  await expect(estimate).toContainText("$198.7M");
  await options.uncheck();
  await expect(estimate).toContainText("$9.5M below");
  const thread = new URL(page.url()).searchParams.get("thread");
  expect(thread).toBeTruthy();

  await example.getByRole("link", { name: "Open cap sheet for Boston" }).click();
  await expect(page).toHaveURL(url =>
    url.pathname === "/cap" && url.searchParams.get("team") === "BOS" && url.searchParams.get("thread") === thread);
  await page.goBack();
  await expect(example).toBeVisible();
  await example.getByRole("link", { name: "Compare players" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/compare" && url.searchParams.get("thread") === thread);
  await expect(page.getByRole("button", { name: /compare .+ vs .+/i }).first()).toBeVisible();
});

test("switching the model returns to the same draft and caret", async ({ page }) => {
  await installBackendStub(page);
  await page.goto("/ask");
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await composer.fill("Boston payroll");
  await composer.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(1, 1));
  await page.getByRole("button", { name: /choose model/ }).click();
  const options = page.getByRole("listbox", { name: "Available models" });
  await expect(options).toBeVisible();
  await page.keyboard.press("Home");
  await expect(options.getByRole("option", { name: /^Auto/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(options).toBeHidden();
  await expect(composer).toBeFocused();
  await composer.press("X");
  await expect(composer).toHaveValue("BXoston payroll");
});
