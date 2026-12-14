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

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`citation preview leads with the evidence ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = page.getByRole("button", { name: /Show source: illustrative_impact · row 19 · impact/ }).first();
    await expect(chip).toBeVisible();
    await chip.scrollIntoViewIfNeeded();
    await settle(page, 300);
    if (entry.name === "phone") await chip.tap();
    else await chip.click();

    const popover = page.locator(".citation-card");
    await expect(popover).toBeVisible({ timeout: 8_000 });
    await expect(popover.getByTestId("citation-headline")).toHaveText("Rowan Example · Impact · 6.4 points/100");
    await expect(popover.getByText("Illustrative impact").first()).toBeVisible();
    await expect(popover.getByText("Illustrative season")).toBeVisible();

    expect(await popover.locator("dl.rounded-md.border").count(), "the headline's single metric is not repeated in a rows box").toBe(0);

    const viewEvidence = popover.getByRole("button", { name: /View evidence/ });
    await expect(viewEvidence).toBeVisible();
    expect(await popover.getByText(/ORDER BY impact DESC/).isVisible(), "the query stays collapsed inside source details").toBe(false);

    const detailsSummary = popover.locator(".citation-source-details summary");
    if (entry.name === "phone") await detailsSummary.tap();
    else await detailsSummary.click();
    await expect(popover.getByText("illustrative_impact", { exact: true })).toBeVisible();
    const queryPre = popover.locator("pre", { hasText: "SELECT player" });
    await expect(queryPre).toBeVisible();

    const scrollRegion = popover.locator("div.flex.min-h-0").first();
    const firstLine = await queryPre.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Array.from(range.getClientRects())[0] ?? el.getBoundingClientRect();
    });
    const regionBox = await scrollRegion.evaluate(el => el.getBoundingClientRect());
    expect(firstLine.top >= regionBox.top - 1 && firstLine.bottom <= regionBox.bottom + 1 && firstLine.left >= regionBox.left - 1 && firstLine.right <= regionBox.right + 1, "the first full query line sits inside the scroll bounds").toBeTruthy();

    await settle(page, 400);
    await evidenceShot(page, testInfo, `${entry.name}-citation-preview`);

    await scrollRegion.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(popover.getByText(/LIMIT 48 OFFSET 0/)).toBeInViewport();
    await expect(popover.getByText("Tool arguments")).toBeInViewport();
    await expect(popover.locator(".citation-source-details dd", { hasText: "impact" }).first()).toBeVisible();
    await expect(viewEvidence, "view evidence stays visible scrolled to the arguments").toBeInViewport();

    if (entry.name === "phone") await detailsSummary.tap();
    else {
      await detailsSummary.focus();
      await page.keyboard.press("Enter");
    }
    await expect(queryPre).toBeHidden();
    if (entry.name === "phone") await detailsSummary.tap();
    else {
      await detailsSummary.focus();
      await page.keyboard.press("Enter");
    }
    await expect(queryPre).toBeVisible();
    await expect(viewEvidence, "view evidence stays visible after collapse and reopen").toBeInViewport();

    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden({ timeout: 8_000 });
    await expect(chip).toBeFocused();
  });

  test(`missing value preview renders the em dash ${entry.name}`, async ({ page }) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = page.getByRole("button", { name: /Show source: illustrative_impact · row 13 · stl/ }).first();
    await expect(chip).toBeVisible();
    await chip.scrollIntoViewIfNeeded();
    if (entry.name === "phone") await chip.tap();
    else await chip.click();
    const popover = page.locator(".citation-card");
    await expect(popover).toBeVisible({ timeout: 8_000 });
    await expect(popover.getByTestId("citation-headline")).toHaveText("Marlowe Example-Extralongname · Stl · —");
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden({ timeout: 8_000 });
  });
}
