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
    const chip = page.getByRole("button", { name: "Source 1: Rowan Example, impact 6.4 points per 100." }).first();
    await expect(chip).toBeVisible();
    await chip.scrollIntoViewIfNeeded();
    await settle(page, 300);
    if (entry.name === "phone") await chip.tap();
    else await chip.click();

    const popover = page.locator(".citation-card");
    await expect(popover).toBeVisible({ timeout: 8_000 });
    await expect(popover.getByTestId("citation-headline")).toHaveText("Rowan Example · Impact · 6.4 points/100");
    expect(await popover.getByTestId("citation-headline").textContent(), "the ambiguous points/100 unit keeps its column label").toContain("Impact");
    await expect(popover.getByText("Illustrative impact").first()).toBeVisible();
    await expect(popover.getByText("Illustrative season")).toBeVisible();

    expect(await popover.locator("dl.rounded-md.border").count(), "the headline's single metric is not repeated in a rows box").toBe(0);

    const viewEvidence = popover.getByRole("button", { name: /View evidence/ });
    await expect(viewEvidence).toBeVisible();
    expect(await popover.getByText(/ORDER BY impact DESC/).isVisible(), "the query stays collapsed inside source details").toBe(false);

    const detailsSummary = popover.locator(".citation-source-details summary");
    if (entry.name === "phone") {
      const summaryBox = await detailsSummary.evaluate(el => { const box = el.getBoundingClientRect(); return { width: box.width, height: box.height }; });
      expect(summaryBox.height, "the source details toggle is a 44px touch target").toBeGreaterThanOrEqual(44);
    }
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

    const sqlEnd = popover.getByText(/LIMIT 48 OFFSET 0/);
    await sqlEnd.evaluate(el => el.scrollIntoView({ block: "nearest" }));
    await expect(sqlEnd, "the SQL ending is reachable in the scroll region").toBeInViewport();

    const playersDd = popover.locator(".citation-source-details dd", { hasText: "Fixture Player 65" }).first();
    await expect(playersDd).toBeVisible();
    await scrollRegion.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const player65Rect = await playersDd.evaluate(el => {
      const text = el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE ? el.firstChild as Text : null;
      if (!text) return null;
      const start = text.data.indexOf("Fixture Player 65");
      if (start < 0) return null;
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + "Fixture Player 65".length);
      return range.getBoundingClientRect();
    });
    expect(player65Rect, "the last player's text range exists in the unclamped arguments").toBeTruthy();
    if (player65Rect) {
      const vh = await page.evaluate(() => window.innerHeight);
      expect(
        player65Rect.top >= -1 && player65Rect.bottom <= vh + 1,
        `the full input scrolls to the last player in view (top=${player65Rect.top} bottom=${player65Rect.bottom})`
      ).toBeTruthy();
    }
    const argsLabel = popover.getByText("Query inputs");
    await expect(argsLabel, "the arguments section uses the evidence drawer's Query inputs name").toHaveCount(1);
    expect(await popover.getByText("Tool arguments").count(), "the old Tool arguments label is gone").toBe(0);
    await argsLabel.evaluate(el => el.scrollIntoView({ block: "nearest" }));
    await expect(argsLabel, "the argument label is reachable on its own").toBeInViewport();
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

  test(`adjacent citations open the right evidence and return focus ${entry.name}`, async ({ page }) => {
    await openGenerative(page, entry.width, entry.height);
    const ptsChip = page.locator("[id$='citation-b1-a0']");
    const astChip = page.locator("[id$='citation-b1-a1']");
    await expect(ptsChip).toHaveAttribute("aria-label", "Source 1: Alex Example, 24.6 points per game.");
    await expect(astChip).toHaveAttribute("aria-label", "Source 2: Alex Example, 7.2 assists per game.");

    if (entry.name === "phone") {
      await ptsChip.scrollIntoViewIfNeeded();
      const bounds = await Promise.all([ptsChip, astChip].map(chip => chip.evaluate(el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width, height: b.height }; })));
      expect(bounds[0].width, "the first target is a real 44px button").toBeGreaterThanOrEqual(44);
      expect(bounds[0].height, "the first target is a real 44px button").toBeGreaterThanOrEqual(44);
      expect(bounds[1].width).toBeGreaterThanOrEqual(44);
      expect(bounds[1].height).toBeGreaterThanOrEqual(44);
      expect(bounds[0].right <= bounds[1].left + 1, "adjacent touch targets never overlap").toBeTruthy();

      for (const chip of [ptsChip, astChip]) {
        const probes = await chip.evaluate(el => {
          const box = el.getBoundingClientRect();
          const cx = box.left + box.width / 2;
          const cy = box.top + box.height / 2;
          return [[cx - 20, cy], [cx + 20, cy], [cx, cy - 20], [cx, cy + 20], [cx - 20, cy - 20], [cx + 20, cy - 20], [cx - 20, cy + 20], [cx + 20, cy + 20]].map(([x, y]) => document.elementFromPoint(x, y) === el);
        });
        expect(probes.every(Boolean), "probes 20px horizontally, vertically and at the corners all land on the chip's own target").toBeTruthy();
      }
    }

    await ptsChip.scrollIntoViewIfNeeded();
    await ptsChip.focus();
    await page.keyboard.press("Enter");
    const popover = page.locator(".citation-card");
    await expect(popover).toBeVisible({ timeout: 8_000 });
    await expect(popover.getByTestId("citation-headline"), "chip 1 opens the points evidence with the redundant Pts label omitted").toHaveText("Alex Example · 24.6 points/game");
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden({ timeout: 8_000 });
    await expect(ptsChip, "focus returns to the points number").toBeFocused();

    if (entry.name === "phone") await astChip.tap();
    else await astChip.click();
    await expect(popover).toBeVisible({ timeout: 8_000 });
    await expect(popover.getByTestId("citation-headline"), "chip 2 opens the assists evidence with the redundant Ast label omitted").toHaveText("Alex Example · 7.2 assists/game");
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden({ timeout: 8_000 });
    await expect(astChip, "focus returns to the assists number").toBeFocused();
  });

  test(`missing value preview renders the em dash ${entry.name}`, async ({ page }) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = page.getByRole("button", { name: /Source 1: Marlowe Example-Extralongname, steals/ }).first();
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

test("desktop without touch keeps the source details toggle compact", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: false });
  const page = await context.newPage();
  try {
    await installBackendStub(page);
    await installTheme(page, "light");
    await page.goto("/?tab=chat&replay=generative");
    await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".citation-chip").first()).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches), "the mouse desktop is not a coarse pointer").toBe(false);
    const chip = page.getByRole("button", { name: "Source 1: Rowan Example, impact 6.4 points per 100." }).first();
    await chip.scrollIntoViewIfNeeded();
    await settle(page, 300);
    await chip.focus();
    await page.keyboard.press("Enter");
    const popover = page.locator(".citation-card");
    await expect(popover).toBeVisible({ timeout: 8_000 });
    const summaryHeight = await popover.locator(".citation-source-details summary").evaluate(el => el.getBoundingClientRect().height);
    expect(summaryHeight, "desktop density stays compact below the touch target").toBeLessThan(44);
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden({ timeout: 8_000 });
  } finally {
    await context.close();
  }
});
