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

test("selecting an artifact moves focus to it after the drawer closes 390px", async ({ page }) => {
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await expect(strip).toBeVisible({ timeout: 10_000 });
  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative scouting memo" }).click();
  await expect(drawer, "the drawer closes on selection").toHaveCount(0, { timeout: 5_000 });
  const heading = page.getByRole("heading", { name: "Offense" }).first();
  await expect(heading, "the memo heading is settled visible after the jump").toBeVisible({ timeout: 5_000 });
  const focusState = await page.evaluate(() => {
    const el = document.activeElement;
    return { anchored: el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor"), text: el?.textContent?.includes("Illustrative scouting memo") ?? false };
  });
  expect(focusState.anchored && focusState.text, "focus sits on the memo anchor after the drawer closes").toBeTruthy();
  await page.keyboard.press("Tab");
  await expect.poll(async () => page.evaluate(() => document.activeElement?.tagName), "the next Tab reaches an action inside the artifact").toBe("BUTTON");
  const actionLabel = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  expect(actionLabel, "the first action belongs to the memo").toContain("memo");
});

test("selecting an artifact by touch moves focus 390px", async ({ page }) => {
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await strip.click();
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative player snapshot" }).click();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Illustrative player snapshot");
  }), "a real tap also lands focus on the selected artifact").toBe(true);
});

test("focus transfer holds under reduced motion 390px", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Fictional 40+ point, 5+ block games since 2020" }).click();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Fictional 40+ point");
  }), "focus transfer is identical under reduced motion, long titles included").toBe(true);
});

test("desktop inline jumps move focus without disturbing expansion 1440px", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  const panel = page.locator(".artifact-rail");
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const tableItem = panel.locator(".rail-item-main", { hasText: "Illustrative shortlist" });
  await tableItem.click();
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Illustrative shortlist");
  }), "a desktop inline jump lands focus on the artifact").toBe(true);
  const expandedMemo = panel.locator(".rail-item-main", { hasText: "Illustrative scouting memo" });
  await expandedMemo.click();
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.closest(".artifact-rail") !== null;
  }), "desktop expansion keeps focus inside the rail instead of jumping").toBe(true);
  await expect(panel, "the desktop panel stays open through the jump").toBeVisible();
});
