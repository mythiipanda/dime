import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

test.use({ hasTouch: true });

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
  return page.getByRole("button", { name: /Source \d+: Alex Example, 7.2 assists/ }).first();
}

async function pageChrome(page: import("playwright/test").Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".dime-header")?.getBoundingClientRect();
    const card = Array.from(document.querySelectorAll(".assistant-turn *")).find(node => node.textContent === "Illustrative reproducible notebook")?.getBoundingClientRect();
    return { scrollX: window.scrollX, scrollY: window.scrollY, headerX: header?.x ?? null, headerY: header?.y ?? null, cardX: card?.x ?? null };
  });
}

async function tabUntilFocused(page: import("playwright/test").Page, locator: import("playwright/test").Locator, cap = 40) {
  for (let i = 0; i < cap; i++) {
    if (await locator.evaluate(node => node === document.activeElement).catch(() => false)) return true;
    await page.keyboard.press("Tab");
  }
  return locator.evaluate(node => node === document.activeElement).catch(() => false);
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`following a citation reveals the cited cells inside the wrapper and Back returns ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await composer.fill("multiline draft line one\nline two\nline three");

    const before = await pageChrome(page);
    const chip = astChip(page);
    await chip.evaluate(el => el.scrollIntoView({ block: "center" }));
    if (entry.name === "phone") await chip.tap();
    else await chip.click();
    const follow = page.getByRole("button", { name: /View evidence/ });
    await expect(follow).toBeVisible();
    if (entry.name === "phone") await follow.tap();
    else await follow.click();

    const sourceRow = page.locator("[id$='source-fx-leaders-row-0']").first();
    await expect(sourceRow).toBeVisible({ timeout: 10_000 });
    const cited = page.locator("td.evidence-cited-cell");
    await expect(cited).toHaveCount(1);
    await expect(cited.first()).toHaveText("7.2");

    const wrapper = page.locator(".source-table-wrap").first();
    await expect.poll(async () => {
      const cellBox = await cited.first().boundingBox();
      const wrapBox = await wrapper.boundingBox();
      return cellBox && wrapBox ? cellBox.x >= wrapBox.x - 1 && cellBox.x + cellBox.width <= wrapBox.x + wrapBox.width + 1 : false;
    }, { timeout: 8_000, message: "the whole cited cell fits inside the table wrapper horizontally" }).toBe(true);

    const during = await pageChrome(page);
    expect(during.scrollX, "the page never scrolls horizontally").toBe(before.scrollX);
    expect(during.headerX, "the header x-position stays put").toBe(before.headerX);
    expect(during.headerY, "the header y-position stays put").toBe(before.headerY);
    expect(during.cardX, "the notebook card x-position stays put").toBe(before.cardX);
    expect(during.cardX, "the notebook card is measured").not.toBeNull();

    await expect.poll(async () => {
      const rowBox = await sourceRow.boundingBox();
      const viewport = page.viewportSize();
      return rowBox && viewport ? rowBox.y >= 0 && rowBox.y < viewport.height : false;
    }, { timeout: 8_000, message: "the cited row settles into vertical view" }).toBe(true);
    const back = page.getByRole("button", { name: /Back to answer/ });
    await expect(back).toBeVisible();
    const pillBox = await back.boundingBox();
    const composerBox = await composer.boundingBox();
    expect(pillBox && composerBox && pillBox.y + pillBox.height <= composerBox.y + 2, "Back clears the multiline composer").toBeTruthy();
    await settle(page, 500);
    await evidenceShot(page, testInfo, `${entry.name}-evidence-followed`);

    if (entry.name === "phone") await back.tap();
    else await back.click();
    await expect(back).toBeHidden();
    const chipId = await chip.getAttribute("id");
    expect(chipId, "the citation chip carries a stable id").toBeTruthy();
    await expect(page.locator(`[id='${chipId}']`)).toBeFocused();
    await expect.poll(async () => {
      const box = await chip.boundingBox();
      const viewport = page.viewportSize();
      return box && viewport ? box.y >= 0 && box.y < viewport.height : false;
    }, { timeout: 5_000, message: "the originating citation scrolled back into view" }).toBe(true);
    const after = await pageChrome(page);
    expect(after.scrollX, "the page stays put horizontally on return").toBe(before.scrollX);
    expect(after.headerX, "the header x-position stays put on return").toBe(before.headerX);
    expect(after.headerY, "the header y-position stays put on return").toBe(before.headerY);
    expect(after.cardX, "the notebook card x-position stays put on return").toBe(before.cardX);
    expect(await composer.inputValue(), "the multiline draft survives the round trip").toBe("multiline draft line one\nline two\nline three");
    await evidenceShot(page, testInfo, `${entry.name}-back-at-answer`);
  });

  test(`the citation round trip is keyboard-complete with real Tab and Enter ${entry.name}`, async ({ page }) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = astChip(page);
    await chip.evaluate(el => el.scrollIntoView({ block: "center" }));
    await chip.click();
    await page.keyboard.press("Escape");
    expect(await tabUntilFocused(page, chip), "tabbing reaches the citation chip").toBe(true);
    await page.keyboard.press("Enter");
    const follow = page.getByRole("button", { name: /View evidence/ });
    await expect(follow).toBeVisible();
    expect(await tabUntilFocused(page, follow, 12), "tabbing reaches View evidence inside the popover").toBe(true);
    await page.keyboard.press("Enter");
    const back = page.getByRole("button", { name: /Back to answer/ });
    await expect(back).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("td.evidence-cited-cell")).toHaveCount(1);
    expect(await tabUntilFocused(page, back, 60), "tabbing reaches the Back to answer pill").toBe(true);
    await page.keyboard.press("Enter");
    await expect(chip).toBeFocused();
    await expect(back).toBeHidden();
  });
}

test("repeated source ids across turns return to the exact originating citation", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  const composer = page.getByRole("textbox", { name: "Message Dime" });
  await expect(composer).toBeEditable({ timeout: 15_000 });
  await composer.fill("and the assists?");
  await composer.press("Enter");
  await expect(page.getByText("Recovery fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toHaveCount(2, { timeout: 20_000 });
  const turnChips = page.getByRole("button", { name: /Source \d+: Alex Example, 7.2 assists/ });
  await expect(turnChips).toHaveCount(2, { timeout: 15_000 });
  await settle(page, 300);
  const firstTurnChip = turnChips.first();
  const secondTurnChip = turnChips.nth(1);
  const firstId = await firstTurnChip.getAttribute("id");
  const secondId = await secondTurnChip.getAttribute("id");
  expect(firstId).toBeTruthy();
  expect(secondId).toBeTruthy();
  expect(firstId === secondId, "citation chip ids are unique across turns").toBe(false);

  await secondTurnChip.evaluate(el => el.scrollIntoView({ block: "center" }));
  await settle(page, 400);
  await secondTurnChip.click();
  const followup = page.getByRole("button", { name: /View evidence/ });
  await expect(followup).toBeVisible({ timeout: 10_000 });
  await followup.click();
  const back = page.getByRole("button", { name: /Back to answer/ });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator(`[id='${secondId}']`)).toBeFocused();
  expect(await page.locator(`[id='${firstId}']`).evaluate(node => node === document.activeElement), "the earlier turn's chip does not steal focus").toBe(false);
});
