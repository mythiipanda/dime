import { expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

for (const width of [320, 390, 640]) {
  test(`navigation drawer contains focus and layers commands ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await installBackendStub(page);
    await installTheme(page, "dark");
    await page.goto("/ask?replay=generative");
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

    await page.locator('.nav-drawer [aria-label="Open command menu"]').first().click();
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
    await expect(page.locator('.nav-drawer [aria-label="Open command menu"]').first(), "focus returns to commands in the drawer").toBeFocused({ timeout: 5_000 });

    await page.keyboard.press("Escape");
    await expect(drawer, "second escape closes the drawer").toHaveCount(0);
    await expect(menuButton, "focus returns to open navigation").toBeFocused({ timeout: 5_000 });
  });
}

async function expectMainItselfFocused(page: import("playwright/test").Page): Promise<void> {
  const mainFocused = await page.evaluate(() => {
    const main = document.querySelector("#dime-main-content");
    return main instanceof HTMLElement && document.activeElement === main;
  });
  expect(mainFocused, "#dime-main-content itself holds focus").toBe(true);
}

test("choosing compare in the drawer closes both layers and focuses the destination 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/ask?replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.getByRole("button", { name: "Tools", exact: true }).click();
  await drawer.getByText("Compare", { exact: true }).first().click();
  await expect(drawer, "drawer closes on destination").toHaveCount(0);
  await settle(page, 600);
  await expect(page, "compare destination reached").toHaveURL(/tab=compare|compare/);
  await expectMainItselfFocused(page);
});

test("entering compare through commands closes both layers and focuses the destination 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/ask?replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.locator('.nav-drawer [aria-label="Open command menu"]').first().click();
  const paletteInput = page.locator('.ds-dialog input[aria-label="Search players, teams, views, and actions"]');
  await expect(paletteInput).toBeVisible({ timeout: 5_000 });
  await paletteInput.fill("Compare");
  await page.keyboard.press("Enter");
  await settle(page, 600);
  await expect(page, "compare destination reached through commands").toHaveURL(/tab=compare|compare/);
  await expect(drawer, "the drawer closes with the commands layer").toHaveCount(0);
  await expect(paletteInput, "commands close on the destination").toHaveCount(0);
  await expectMainItselfFocused(page);
});

test("tapping a saved chat closes both layers and focuses the destination 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.route(/\/api\/threads(\?[^/]*)?$/, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ threads: [{ id: "saved-one", title: "Lakers cap", updated: "2026-12-12T10:10:00Z", turns: 3 }] }),
    });
  });
  await page.goto("/ask?thread=empty");
  await expect(page.getByRole("textbox", { name: "Message Dime" })).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator('button[title="Lakers cap"]').click();
  await expect(drawer, "drawer closes on the saved chat").toHaveCount(0);
  await settle(page, 600);
  await expect(page, "saved chat destination reached").toHaveURL(/thread=saved-one/);
  await expectMainItselfFocused(page);
});

test("selecting a player through commands closes both layers and focuses the destination 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.route(/\/api\/resolve(\?.*)?$/, async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ rows: { players: [{ id: 2544, full_name: "Jayson Tatum" }], teams: [] } }),
    });
  });
  await page.goto("/ask?replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.locator('.nav-drawer [aria-label="Open command menu"]').first().click();
  const paletteInput = page.locator('.ds-dialog input[aria-label="Search players, teams, views, and actions"]');
  await expect(paletteInput).toBeVisible({ timeout: 5_000 });
  await paletteInput.fill("Tatum");
  const hit = page.locator(".ds-dialog").getByText("Jayson Tatum").first();
  await expect(hit, "the entity hit resolves").toBeVisible({ timeout: 8_000 });
  await page.keyboard.press("Enter");
  await settle(page, 600);
  await expect(page, "player destination reached").toHaveURL(/player=Jayson/);
  await expect(drawer, "the drawer closes with the entity selection").toHaveCount(0);
  await expect(paletteInput, "commands close on the entity selection").toHaveCount(0);
  await expectMainItselfFocused(page);
});

test("header commands then escape returns focus to open navigation 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/ask?replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });

  await page.locator('button[aria-label="Open command palette"]').first().click();
  const paletteInput = page.locator('.ds-dialog input[aria-label="Search players, teams, views, and actions"]');
  await expect(paletteInput).toBeVisible({ timeout: 5_000 });
  await paletteInput.fill("Compare");
  await page.keyboard.press("Enter");
  await settle(page, 600);
  await expect(page, "compare destination reached from header commands").toHaveURL(/tab=compare|compare/);

  const menuButton = page.getByRole("button", { name: "Open navigation" });
  await menuButton.click();
  const drawer = page.locator(".nav-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(drawer, "escape closes the drawer").toHaveCount(0);
  await expect(menuButton, "escape returns focus to open navigation, not the main content").toBeFocused({ timeout: 5_000 });
});

test("resize across the breakpoint dismisses the drawer cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 844 });
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.goto("/ask?replay=generative");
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
  const focusVisible = await page.evaluate(() => {
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body && active.getBoundingClientRect().width > 0;
  });
  expect(focusVisible, "focus lands somewhere visible above the breakpoint").toBe(true);

  await page.setViewportSize({ width: 640, height: 844 });
  await settle(page, 500);
  await expect(drawer, "returning below the breakpoint does not resurrect the drawer").toHaveCount(0);
});

test.describe("touch navigation", () => {
  test.use({ hasTouch: true });

  test("touch tap on the scrim closes the drawer 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installBackendStub(page);
    await installTheme(page, "dark");
    await page.goto("/ask?replay=generative");
    await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Open navigation" }).tap();
    const drawer = page.locator(".nav-drawer");
    await expect(drawer).toBeVisible({ timeout: 5_000 });
    const scrim = page.locator(".ds-dialog-backdrop");
    const exposedEdge = await scrim.evaluate(element => ({ x: element.clientWidth - 16, y: element.clientHeight / 2 }));
    await scrim.tap({ position: exposedEdge });
    await expect(drawer, "scrim tap closes the drawer").toHaveCount(0);
  });
});
