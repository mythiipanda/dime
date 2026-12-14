import { expect, installBackendStub, installTheme, test } from "../../support/harness";

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
}

test("mobile artifacts drawer keeps its target onscreen and contains and restores focus", async ({ page }) => {
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await expect(strip).toBeVisible({ timeout: 10_000 });
  const box = await strip.boundingBox();
  expect(box, "the strip target exists").toBeTruthy();
  expect(box!.width, "the strip target is the full 44px").toBeGreaterThanOrEqual(44);
  expect(box!.x + box!.width, "the full strip target is onscreen at 390px").toBeLessThanOrEqual(390);

  const transcript = page.locator(".conversation").first();
  const scrollBefore = await transcript.evaluate(el => el.scrollTop);
  await page.getByRole("textbox").first().fill("hold this draft");

  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer, "Enter opens the drawer").toBeVisible({ timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => document.activeElement?.closest(".rail-drawer") !== null), "focus moves inside the drawer").toBe(true);

  for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
  await expect.poll(async () => page.evaluate(() => document.activeElement?.closest(".rail-drawer") !== null), "thirty tabs keep focus contained inside the drawer").toBe(true);

  await page.keyboard.press("Escape");
  await expect(drawer, "Escape closes the drawer").toHaveCount(0, { timeout: 5_000 });
  await expect(strip, "Escape returns focus to the strip trigger").toBeFocused();
  await expect(page.getByRole("textbox").first(), "the draft survives dismissal").toHaveValue("hold this draft");
  const scrollAfter = await transcript.evaluate(el => el.scrollTop);
  expect(scrollAfter, "the transcript scroll survives dismissal").toBe(scrollBefore);

  await strip.click();
  await expect(drawer, "tap reopens the drawer").toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(strip, "the touch path also returns focus to the strip").toBeFocused();
});

test("desktop artifacts panel is unchanged and renders no drawer", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  await expect(page.locator(".artifact-rail"), "the desktop rail panel still renders").toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".rail-drawer"), "the drawer never renders on desktop").toHaveCount(0);
});
