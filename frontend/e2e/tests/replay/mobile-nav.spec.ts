import { expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

for (const width of [320, 390, 640]) {
  test(`navigation drawer contains focus and layers commands ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await installBackendStub(page);
    await installTheme(page, "dark");
    await page.goto("/?tab=chat&replay=generative");
    await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

    const menuButton = page.getByRole("button", { name: "Open navigation" });
    await menuButton.click();
    const drawer = page.locator(".nav-drawer");
    await expect(drawer, "drawer opens").toBeVisible({ timeout: 5_000 });
    const focusInside = await page.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLElement && !!active.closest(".nav-drawer");
    });
    expect(focusInside, "focus moves inside the drawer on open").toBe(true);

    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press("Tab");
      const containment = await page.evaluate(() => {
        const active = document.activeElement;
        return active instanceof HTMLElement && !!active.closest(".nav-drawer");
      });
      if (!containment) break;
    }
    const stillContained = await page.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLElement && !!active.closest(".nav-drawer");
    });
    expect(stillContained, "Tab stays inside the drawer over 30 presses").toBe(true);

    await page.locator('.nav-drawer [aria-label="Search"]').first().click();
    const paletteInput = page.locator('.ds-dialog input[aria-label="Search players, teams, views, and actions"]');
    await expect(paletteInput, "commands opens").toBeVisible({ timeout: 5_000 });
    const paletteAbove = await page.evaluate(() => {
      const input = document.querySelector('.ds-dialog input[aria-label="Search players, teams, views, and actions"]');
      if (!(input instanceof HTMLElement)) return false;
      const rect = input.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit instanceof HTMLElement && !!input.closest(".ds-dialog")?.contains(hit);
    });
    expect(paletteAbove, "commands layers above the drawer").toBe(true);

    await page.keyboard.press("Escape");
    await expect(paletteInput, "first escape closes only commands").toHaveCount(0);
    await expect(drawer, "drawer survives the first escape").toBeVisible();
    await expect(page.locator('.nav-drawer [aria-label="Search"]').first(), "focus returns to commands in the drawer").toBeFocused({ timeout: 5_000 });

    await page.keyboard.press("Escape");
    await expect(drawer, "second escape closes the drawer").toHaveCount(0);
    await expect(menuButton, "focus returns to open navigation").toBeFocused({ timeout: 5_000 });
  });
}

test("choosing a destination closes both layers and focuses it 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.getByText("Compare", { exact: true }).first().click();
  await expect(drawer, "drawer closes on destination").toHaveCount(0);
  await settle(page, 600);
  await expect(page, "compare destination reached").toHaveURL(/tab=compare|compare/);
  const focusInMain = await page.evaluate(() => {
    const active = document.activeElement;
    const main = document.querySelector("#dime-main-content");
    return active instanceof HTMLElement && main instanceof HTMLElement && (active === main || main.contains(active));
  });
  expect(focusInMain, "focus lands in the destination").toBe(true);
});

test("resize across the breakpoint dismisses the drawer cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.setViewportSize({ width: 900, height: 844 });
  await settle(page, 500);
  await expect(drawer, "drawer gone above the breakpoint").toHaveCount(0);
  await expect(page.locator(".dime-sidebar").first(), "desktop sidebar takes over").toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no horizontal overflow after resize").toBeLessThanOrEqual(0);
});

test("touch tap on the scrim closes the drawer 390px", async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "touch-only");
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Open navigation" }).tap();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.locator(".ds-dialog-backdrop").tap();
  await expect(drawer, "scrim tap closes the drawer").toHaveCount(0);
});
