import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".citation-chip").first()).toBeVisible({ timeout: 10_000 });
}

function astChip(page: import("playwright/test").Page) {
  return page.getByRole("button", { name: /Show source:.*ast/ }).first();
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`following a citation highlights the cited cells and Back to answer returns focus ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = astChip(page);
    await chip.scrollIntoViewIfNeeded();
    await chip.click();
    const follow = page.getByRole("button", { name: /View evidence/ });
    await expect(follow).toBeVisible();
    await follow.click();

    const sourceRows = page.locator("[id$='source-fx-leaders-row-0']");
    await expect(sourceRows.first()).toBeVisible({ timeout: 10_000 });
    const cited = page.locator("td.evidence-cited-cell");
    await expect(cited).toHaveCount(1);
    await expect(cited.first()).toHaveText("7.2");
    await expect(cited.first()).toHaveAttribute("data-col", "ast");
    const cellBox = await cited.first().boundingBox();
    const viewport = page.viewportSize();
    expect(cellBox && viewport && cellBox.x + cellBox.width > 0 && cellBox.x < viewport.width, "the cited far-right cell scrolled into horizontal view").toBeTruthy();

    const back = page.getByRole("button", { name: /Back to answer/ });
    await expect(back).toBeVisible();
    await expect.poll(async () => {
      const box = await sourceRows.first().boundingBox();
      return box && viewport ? box.y >= 0 && box.y < viewport.height : false;
    }, { timeout: 8_000, message: "the cited row settled into vertical view" }).toBe(true);
    await settle(page, 500);
    await evidenceShot(page, testInfo, `${entry.name}-evidence-followed`);

    await back.click();
    await expect(back).toBeHidden();
    const chipId = await chip.getAttribute("id");
    expect(chipId, "the citation chip carries a stable id").toBeTruthy();
    await expect(page.locator(`[id='${chipId}']`)).toBeFocused();
    await expect.poll(async () => {
      const box = await chip.boundingBox();
      return box && viewport ? box.y >= 0 && box.y < viewport.height : false;
    }, { timeout: 5_000, message: "the originating citation scrolled back into view" }).toBe(true);
    await evidenceShot(page, testInfo, `${entry.name}-back-at-answer`);
  });

  test(`the citation round trip is keyboard-complete ${entry.name}`, async ({ page }) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = astChip(page);
    await chip.scrollIntoViewIfNeeded();
    await chip.focus();
    await expect(chip).toBeFocused();
    await page.keyboard.press("Enter");
    const follow = page.getByRole("button", { name: /View evidence/ });
    await expect(follow).toBeVisible();
    await follow.focus();
    await page.keyboard.press("Enter");
    const back = page.getByRole("button", { name: /Back to answer/ });
    await expect(back).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("td.evidence-cited-cell")).toHaveCount(1);
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(chip).toBeFocused();
    await expect(back).toBeHidden();
  });
}

test("repeated source ids across turns return to the exact originating citation", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await composer.pressSequentially("and the assists?", { delay: 3 });
  await composer.press("Enter");
  await expect(page.getByText("Recovery fixture").first()).toBeVisible({ timeout: 20_000 });
  const turnChips = page.getByRole("button", { name: /Show source:.*ast/ });
  await expect(turnChips).toHaveCount(2, { timeout: 15_000 });
  const firstTurnChip = turnChips.first();
  const secondTurnChip = turnChips.nth(1);
  const firstId = await firstTurnChip.getAttribute("id");
  const secondId = await secondTurnChip.getAttribute("id");
  expect(firstId).toBeTruthy();
  expect(secondId).toBeTruthy();
  expect(firstId === secondId, "citation chip ids are unique across turns").toBe(false);

  await secondTurnChip.scrollIntoViewIfNeeded();
  await secondTurnChip.click();
  await page.getByRole("button", { name: /View evidence/ }).click();
  const back = page.getByRole("button", { name: /Back to answer/ });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator(`[id='${secondId}']`)).toBeFocused();
  expect(await page.locator(`[id='${firstId}']`).evaluate(node => node === document.activeElement), "the earlier turn's chip does not steal focus").toBe(false);
});
