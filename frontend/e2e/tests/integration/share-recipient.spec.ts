import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

test("cap share link mints and renders a read-only recipient view", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await installTheme(page, "light");
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.getByRole("button", { name: "Sign a free agent" }).click();
  await page.getByLabel("Player", { exact: true }).fill("Recipient Smoke");
  await page.getByLabel("Salary (millions of dollars per year)", { exact: true }).fill("2.25");
  await page.getByRole("button", { name: "Add signing", exact: true }).click();
  await page.getByRole("button", { name: "Share scenario", exact: true }).click();
  const linkInput = page.getByLabel("share link");
  await expect(linkInput).toBeVisible({ timeout: 15_000 });
  const link = await linkInput.inputValue();
  expect(link).toContain("/s/");
  await installTheme(page, "dark");
  await page.goto(link);
  await expect(page.getByText("shared cap scenario")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("BOS · 2026-27", { exact: false })).toBeVisible();
  await expect(page.getByText(/sign Recipient Smoke/).first()).toBeVisible();
  await expect(page.getByText(/Evaluated live against the current warehouse snapshot/)).toBeVisible();
  await expect(page.getByText(/read-only view/)).toBeVisible();
  await expect(page.getByLabel("signing name")).toHaveCount(0);
  await settle(page);
  await evidenceShot(page, testInfo, "shared-recipient");
});
