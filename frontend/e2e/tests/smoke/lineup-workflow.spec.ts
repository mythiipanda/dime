import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

test("lineup audit workflow builds a provider-free request draft", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=workflows");
  await expect(page.getByRole("heading", { name: "Good questions. Better decisions." })).toBeVisible();
  await page.getByRole("button", { name: /Lineup audit/ }).click();
  await expect(page.getByRole("heading", { name: "Lineup audit" })).toBeVisible();
  await page.getByLabel(/^Team/).selectOption("LAL");
  await page.getByLabel(/Minimum minutes/).selectOption("100");
  await expect(page.getByText("Ready to run")).toBeVisible();
  await page.getByText("Preview request").click();
  await expect(page.locator("pre")).toContainText("Prepare a lineup audit");
  await expect(page.locator("pre")).toContainText("LAL");
  await expect(page.locator("pre")).toContainText("100");
  await settle(page);
  await evidenceShot(page, testInfo, "lineup-workflow");
  await expect(page).toHaveScreenshot("lineup-workflow-desktop-light.png");
});
