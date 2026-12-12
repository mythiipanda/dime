import { evidenceShot, expect, installBackendStub, installTheme, settle, screenshotsEnabled, test, type ThemeName } from "../../support/harness";

const matrix: { name: string; width: number; height: number; theme: ThemeName }[] = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "mobile-dark", width: 390, height: 844, theme: "dark" },
];

for (const entry of matrix) {
  test(`cap fixture grid renders ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, entry.theme);
    await installBackendStub(page);
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByRole("combobox", { name: "Team" })).toHaveValue("BOS");
    await expect(page.getByRole("group", { name: /cap orientation/ })).toBeVisible();
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    if (entry.width > 400) await expect(page.getByRole("button", { name: "Sign a free agent", exact: true })).toBeVisible();
    await expect(page.getByText(/fetched Nov 20, 2026/)).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "cap-fixture");
    if (screenshotsEnabled()) await expect(page).toHaveScreenshot(`cap-fixture-${entry.name}.png`);
  });
}

test("cap fixture scenario interactions reprice and explain payroll", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await installBackendStub(page);
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.locator("button[title^='player option']").first().click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
  await page.getByRole("button", { name: "Payroll math for 2027-28" }).click();
  await expect(page.getByRole("dialog")).toContainText("Roster payroll");
  await expect(page.getByRole("dialog")).toContainText("Dead money");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sign a free agent", exact: true }).click();
  await page.getByLabel("Signing name").fill("Harness Signing");
  await page.getByLabel("Signing amount in millions of dollars per year").fill("1.5");
  await page.getByRole("button", { name: "Add signing", exact: true }).click();
  await expect(page.getByText(/sign Harness Signing/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share scenario", exact: true })).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "cap-scenario");
});

test("cap fixture player row menu adds a waiver", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await installBackendStub(page);
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.getByText("Jayson Tatum").hover();
  await page.getByRole("button", { name: "Actions for Jayson Tatum" }).click();
  await page.getByRole("button", { name: "Waive", exact: true }).click();
  await expect(page.getByText(/waive Jayson Tatum/)).toBeVisible();
  await expect(page.getByText("1 move")).toBeVisible();
});

for (const width of [1440, 320]) {
  test(`option toggle accessible action copy is state-aware at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await installBackendStub(page);
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    const decline = page.getByRole("button", {
      name: /player option for Jayson Tatum in 2028-29: mark declined in the scenario/,
    });
    await expect(decline).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "option-before");
    await decline.click();
    await expect(page.getByRole("button", {
      name: /player option for Jayson Tatum in 2028-29: clear the decline from the scenario/,
    })).toBeVisible();
    await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "option-after", width === 320);
    if (width === 320) {
      await page.getByText(/Evaluation season 2028-29/).scrollIntoViewIfNeeded();
      await settle(page);
      await evidenceShot(page, testInfo, "option-after-scenario", true);
    }
  });
}
