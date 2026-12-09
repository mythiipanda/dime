import { evidenceShot, expect, installBackendStub, installTheme, settle, screenshotsEnabled, test } from "../../support/harness";

test("lineup audit workflow builds a provider-free request draft", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await installBackendStub(page);
  await page.goto("/?tab=workflows");
  await expect(page.getByRole("button", { name: /Opponent scouting report/ })).toBeVisible();
  await page.getByRole("button", { name: /Lineup audit/ }).click();
  await expect(page.getByRole("heading", { name: "Lineup audit" })).toBeVisible();
  await page.getByLabel(/^Team/).selectOption("LAL");
  await expect(page.getByText("1 required field left")).toBeVisible();
  await page.getByLabel(/Minimum minutes/).selectOption({ index: 2 });
  await expect(page.getByText("Ready to start")).toBeVisible();
  await page.getByText("Preview request").click();
  await expect(page.locator("pre")).toContainText("Prepare a lineup audit");
  await expect(page.locator("pre")).toContainText("LAL");
  await expect(page.locator("pre")).toContainText("100 minutes");
  await settle(page);
  await evidenceShot(page, testInfo, "lineup-workflow");
  if (screenshotsEnabled()) await expect(page).toHaveScreenshot("lineup-workflow-desktop-light.png");
});
