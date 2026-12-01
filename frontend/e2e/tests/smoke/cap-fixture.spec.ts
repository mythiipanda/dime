import { evidenceShot, expect, installTheme, settle, test, type ThemeName } from "../../support/harness";

const matrix: { name: string; width: number; height: number; theme: ThemeName }[] = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "mobile-dark", width: 390, height: 844, theme: "dark" },
];

for (const entry of matrix) {
  test(`cap fixture grid renders ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, entry.theme);
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByText("BOS · payroll estimate by season")).toBeVisible();
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    await expect(page.getByText("payroll estimate", { exact: true })).toBeVisible();
    await expect(page.getByText(/salaries as of 2026-11-20/)).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "cap-fixture");
    await expect(page).toHaveScreenshot(`cap-fixture-${entry.name}.png`);
  });
}

test("cap fixture scenario interactions reprice and explain payroll", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.locator("button[title^='player option']").first().click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
  await page.getByRole("button", { name: "Payroll math for 2027-28" }).click();
  await expect(page.getByRole("dialog")).toContainText("Roster payroll");
  await expect(page.getByRole("dialog")).toContainText("Dead money");
  await page.keyboard.press("Escape");
  await page.getByLabel("Signing name").fill("Harness Signing");
  await page.getByLabel("Signing amount in millions of dollars per year").fill("1.5");
  await page.getByRole("button", { name: "Add signing", exact: true }).click();
  await expect(page.getByText(/sign Harness Signing/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share scenario", exact: true })).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "cap-scenario");
});
