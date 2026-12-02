import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

for (const width of [1440, 320]) {
  test(`clearing a future option-only draft archives that draft before reload at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    const toggle = page.locator("button[title^='player option']").first();
    await toggle.click();
    await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
    await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
    await page.waitForTimeout(1_200);
    const objectId = await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"));
    expect(objectId, "the future option draft is keyed to its option season").toBeTruthy();
    if (width === 320) {
      await page.getByText(/Evaluation season 2028-29/).scrollIntoViewIfNeeded();
      await settle(page);
    }
    await evidenceShot(page, testInfo, "future-draft-before-clear", width === 320);
    const archiveRequest = page.waitForRequest(
      request => request.method() === "PATCH" && request.url().includes(`/api/objects/${encodeURIComponent(objectId ?? "")}`),
      { timeout: 4_000 },
    ).catch(() => null);
    await toggle.click();
    await expect(page.getByText(/No moves yet/)).toBeVisible();
    const archived = await archiveRequest;
    expect(archived, "clearing the draft archives the future-season object").not.toBeNull();
    await page.waitForTimeout(1_000);
    expect(await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"))).toBeNull();
    await page.reload();
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
    await expect(page.getByText(/Evaluation season 2028-29/)).toHaveCount(0);
    await settle(page);
    await evidenceShot(page, testInfo, "future-draft-after-reload", width === 320);
  });
}

test("a slow draft bootstrap cannot resurrect moves after the user clears them", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  const toggle = page.locator("button[title^='player option']").first();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await page.waitForTimeout(1_200);
  expect(await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"))).toBeTruthy();
  await page.route(/\/api\/objects\/[^/]+$/, async route => {
    if (route.request().method() === "GET")
      await new Promise(resolve => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/No moves yet/)).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
  await expect(page.getByText(/Evaluation season 2028-29/)).toHaveCount(0);
});
