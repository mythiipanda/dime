import { expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function installReplayHold(page: import("playwright/test").Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __dimeReplayHold?: () => Promise<void> | void; __dimeReplayRelease?: () => void };
    const state = { released: false, waiters: [] as (() => void)[] };
    w.__dimeReplayHold = () => state.released ? undefined : new Promise<void>(resolve => state.waiters.push(resolve));
    w.__dimeReplayRelease = () => {
      state.released = true;
      state.waiters.splice(0).forEach(resolve => resolve());
    };
  });
}

async function waitStreamHeld(page: import("playwright/test").Page) {
  const transcript = page.locator(".conversation").first();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const first = await transcript.evaluate(el => el.scrollHeight);
    await page.waitForTimeout(400);
    const second = await transcript.evaluate(el => el.scrollHeight);
    if (first === second && first > 0) return;
  }
  throw new Error("the replay stream never settled into the hold");
}


const widths = [320, 390, 430];

for (const width of widths) {
  for (const theme of ["dark", "light"] as const) {
    test(`composer keeps the new-chat margins as artifacts arrive ${width}px ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await installTheme(page, theme);
      await installBackendStub(page);
      await page.goto("/?tab=chat");
      const composer = page.locator(".composer-input").first();
      await expect(composer).toBeVisible({ timeout: 20_000 });
      const emptyWidth = await composer.evaluate(el => el.getBoundingClientRect().width);
      expect(emptyWidth, `empty composer nearly full width at ${width}px`).toBeGreaterThan(width - 60);

      await page.goto(`/?tab=chat&replay=generative&thread=width-${width}-${theme}`);
      await expect(page.getByRole("button", { name: "Copy answer" }).first(), "turn committed").toBeVisible({ timeout: 30_000 });
      await settle(page, 500);
      const headerTrigger = page.locator(".artifact-header-slot .rail-strip-open");
      await expect(headerTrigger, "artifact trigger lives in the header, not a layout column").toBeVisible();
      await expect(page.locator(".rail-strip"), "no in-flow strip column at mobile widths").toHaveCount(0);
      const settledWidth = await composer.evaluate(el => el.getBoundingClientRect().width);
      expect(Math.abs(settledWidth - emptyWidth), `composer width unchanged with artifacts (${emptyWidth} vs ${settledWidth})`).toBeLessThanOrEqual(1);
      expect(settledWidth, `composer keeps 20px margins with artifacts`).toBeGreaterThan(width - 60);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "no horizontal overflow").toBeLessThanOrEqual(0);
    });
  }
}

test("drawer interactions preserve draft, caret and scroll — escape returns to the header trigger 390px", async ({ page }) => {
  await installReplayHold(page);
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await waitStreamHeld(page);
  const composer = page.locator(".composer-input").first();
  await composer.fill("width continuity draft");
  await composer.evaluate(el => {
    const input = el as HTMLTextAreaElement | HTMLInputElement;
    input.focus();
    input.setSelectionRange(6, 11);
  });
  const transcript = page.locator(".conversation").first();
  await transcript.evaluate(el => { el.scrollTop = Math.min(600, el.scrollHeight - el.clientHeight); });
  const scrollSet = await transcript.evaluate(el => el.scrollTop);
  expect(scrollSet, "a nonzero reading position established before the drawer").toBeGreaterThan(0);
  const headerTrigger = page.locator(".artifact-header-slot .rail-strip-open");
  await expect(headerTrigger, "header trigger visible once artifacts stream in").toBeVisible({ timeout: 20_000 });

  await headerTrigger.click();
  const drawer = page.locator(".rail-drawer");
  await expect(drawer, "drawer opens from the header trigger").toBeVisible({ timeout: 5_000 });
  const memo = drawer.locator(".rail-item-main", { hasText: "Illustrative scouting memo" });
  await memo.click();
  await expect(drawer, "drawer closes after selection").toHaveCount(0);
  await settle(page, 400);
  const backButton = page.getByRole("button", { name: "Back to reading" });
  await expect(backButton, "inline jump offers return").toBeVisible({ timeout: 5_000 });

  await backButton.click();
  await settle(page, 1400);
  const scrollAfter = await transcript.evaluate(el => el.scrollTop);
  expect(Math.abs(scrollAfter - scrollSet), `reading position restored within 2px (${scrollSet} vs ${scrollAfter})`).toBeLessThanOrEqual(2);
  await expect(composer, "draft survives drawer and jumps").toHaveValue("width continuity draft");
  const caret = await composer.evaluate(el => {
    const input = el as HTMLTextAreaElement | HTMLInputElement;
    return { start: input.selectionStart, end: input.selectionEnd };
  });
  expect(caret.start === 6 && caret.end === 11, `caret selection preserved (${caret.start}–${caret.end})`).toBe(true);
  expect(await page.evaluate(() => window.scrollY), "window never scrolls").toBe(0);

  await headerTrigger.click();
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(drawer, "escape closes the drawer").toHaveCount(0);
  await expect(page.locator(".artifact-header-slot .rail-strip-open"), "escape returns focus to the header trigger").toBeFocused({ timeout: 5_000 });
});
