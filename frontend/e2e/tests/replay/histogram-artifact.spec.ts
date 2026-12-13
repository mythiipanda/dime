import { expect, installBackendStub, installTheme, settle, screenshotsEnabled, test, type ThemeName } from "../../support/harness";

const matrix: { name: string; width: number; height: number; theme: ThemeName }[] = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "desktop-dark", width: 1440, height: 900, theme: "dark" },
  { name: "mobile-light", width: 390, height: 844, theme: "light" },
  { name: "mobile-dark", width: 390, height: 844, theme: "dark" },
];

for (const entry of matrix) {
  test(`histogram replay renders and navigates ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installBackendStub(page);
    await installTheme(page, entry.theme);
    await page.goto("/?tab=chat&replay=histogram");
    await expect(page.getByText("Histogram fixture").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("No verified claims · Origin: not declared.")).toBeVisible({ timeout: 15_000 });
    const card = page.locator(".artifact-shell-flat").filter({ has: page.getByRole("heading", { name: "Illustrative wing scoring distribution", exact: true }) }).first();
    await expect(card).toBeVisible();
    const chart = card.locator("svg[role='listbox']").first();
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute("aria-label", /highest-frequency bin/);
    await expect(chart).toHaveAttribute("aria-label", /missing and shown as a gap, not zero/);
    await expect(chart).toHaveAttribute("aria-orientation", "horizontal");
    await expect(card.locator("line[stroke-dasharray='3 3']")).toHaveCount(1);
    await chart.focus();
    await page.keyboard.press("ArrowRight");
    await expect(card.locator("p[aria-live='polite']")).toHaveText("Bin 27.5–30: 12 observations");
    await page.keyboard.press("End");
    await expect(card.locator("p[aria-live='polite']")).toHaveText("Bin 37.5–40: 2 observations");
    await card.getByRole("radio", { name: "Table" }).click();
    await expect(card.getByRole("columnheader", { name: /Points per game bin/ })).toBeVisible();
    await expect(card.locator("[role='meter']")).toHaveCount(0);
    await expect(card.getByText("30–32.5", { exact: true })).toBeVisible();
    await expect(card.getByText("37.5–40", { exact: true })).toBeVisible();
    await card.getByRole("radio", { name: "Chart" }).click();
    await expect(chart).toBeVisible();
    if (entry.width < 600) await page.setViewportSize({ width: entry.width, height: 1200 });
    await page.reload();
    await expect(page.getByText("Histogram fixture").first()).toBeVisible({ timeout: 15_000 });
    await expect(chart).toBeVisible();
    await card.evaluate(element => element.scrollIntoView({ block: "center" }));
    await settle(page, 650);
    if (screenshotsEnabled()) await expect(card).toHaveScreenshot(`histogram-${entry.name}.png`);
  });
}
