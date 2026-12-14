import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

test.use({ hasTouch: true });

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`inline figure drawer matches the source table ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const transcript = page.locator(".conversation").first();
    const composer = page.locator("textarea").first();
    await composer.fill("multiline draft line one\nline two\nline three");
    const figure = page.locator(".assistant-turn .evidence-figure-link", { hasText: "6.4" }).first();
    await expect(figure).toBeVisible({ timeout: 10_000 });
    await figure.evaluate(el => el.scrollIntoView({ block: "center" }));
    await settle(page, 400);
    const transcriptBefore = await transcript.evaluate(el => el.scrollTop);
    if (entry.name === "phone") await figure.tap();
    else await figure.click();

    const drawer = page.locator(".evidence-drawer");
    await expect(drawer).toBeVisible({ timeout: 8_000 });
    await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Rowan Example · 6.4 points/100");
    await expect(drawer.locator(".evidence-drawer-subtitle")).toContainText("Row 19 of 24");
    await expect(drawer.locator(".evidence-drawer-query")).toContainText("Query inputs");
    await expect(drawer.locator(".evidence-drawer-query")).toContainText("stat: impact");
    const impactHeader = drawer.locator("thead th", { hasText: "impact" }).first();
    await expect(impactHeader).toContainText("points/100");
    const citedCell = drawer.locator("td.evidence-cell-anchored").first();
    await expect(citedCell).toHaveText("6.4");

    const missingCell = drawer.locator("tbody tr", { hasText: "Marlowe" }).first().locator("td[data-col=stl]");
    await expect(missingCell).toHaveText("—");

    await expect.poll(async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
      const rowEl = el.querySelector("tr.evidence-row-target");
      if (!rowEl) return { ok: false } as const;
      const cells = Array.from(rowEl.querySelectorAll("td"));
      const wrapRect = el.getBoundingClientRect();
      const pinnedEdge = cells[0].getBoundingClientRect().right;
      const cited = rowEl.querySelector("td.evidence-cell-anchored")?.getBoundingClientRect();
      if (!cited) return { ok: false } as const;
      const exposed = cells.slice(1).find(c => c.getBoundingClientRect().right > pinnedEdge + 2);
      const exposedClear = exposed ? exposed.getBoundingClientRect().left >= pinnedEdge - 2 : true;
      return {
        ok: cited.right <= wrapRect.right + 1 && cited.left >= pinnedEdge - 2 && exposedClear,
        citedRight: cited.right, wrapRight: wrapRect.right,
      } as const;
    }), { timeout: 8_000, message: "the cited cell lands inside the drawer table wrap on whole-column boundaries" }).toMatchObject({ ok: true });

    await expect.poll(async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
      const rowEl = el.querySelector("tr.evidence-row-target");
      if (!rowEl) return { ok: false } as const;
      const wrapRect = el.getBoundingClientRect();
      const rowRect = rowEl.getBoundingClientRect();
      const headerBottom = Math.max(...Array.from(el.querySelectorAll("thead th")).map(t => t.getBoundingClientRect().bottom), wrapRect.top);
      return { ok: rowRect.top >= headerBottom - 1 && rowRect.bottom <= wrapRect.bottom + 1, rowTop: rowRect.top, headerBottom, wrapBottom: wrapRect.bottom } as const;
    }), { timeout: 8_000, message: "the reveal brings Rowan's row inside the drawer table below the pinned header" }).toMatchObject({ ok: true });

    await expect.poll(async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
      const rows = Array.from(el.querySelectorAll("tbody tr"));
      const wrapRect = el.getBoundingClientRect();
      const headerBottom = Math.max(...Array.from(el.querySelectorAll("thead th")).map(t => t.getBoundingClientRect().bottom), wrapRect.top);
      const exposed = rows.find(r => r.getBoundingClientRect().bottom > headerBottom + 2);
      if (!exposed) return { ok: false } as const;
      const top = exposed.getBoundingClientRect().top;
      return { ok: top >= headerBottom - 2, top, headerBottom } as const;
    }), { timeout: 8_000, message: "the first exposed row starts cleanly below the pinned header, no chopped digits" }).toMatchObject({ ok: true });

    const pinnedIdentity = drawer.locator("tbody tr", { hasText: "Rowan Example" }).first().locator("td").first();
    await expect(pinnedIdentity).toContainText("Rowan Example");

    await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Rowan Example · 6.4 points/100");
    await expect(drawer.locator(".evidence-drawer-subtitle")).toContainText("Illustrative impact");
    const details = drawer.locator(".evidence-drawer-provenance");
    const detailsSummary = details.locator("summary");
    await expect(detailsSummary).toHaveText("Source details");
    const wrapScrollBeforeDetails = await drawer.locator(".evidence-drawer-tablewrap").evaluate(el => el.scrollTop);
    const rowPositionBefore = await drawer.locator("tr.evidence-row-target").evaluate(el => el.getBoundingClientRect().top);
    if (entry.name === "phone") await detailsSummary.tap();
    else {
      await detailsSummary.focus();
      await page.keyboard.press("Enter");
    }
    await expect(details.locator("dd", { hasText: "illustrative_impact" })).toBeVisible();
    expect(await drawer.locator(".evidence-drawer-tablewrap").evaluate(el => el.scrollTop), "expanding source details never moves the cited row").toBe(wrapScrollBeforeDetails);
    expect(await drawer.locator("tr.evidence-row-target").evaluate(el => el.getBoundingClientRect().top), "the cited row stays put through expansion").toBe(rowPositionBefore);
    await settle(page, 300);
    await evidenceShot(page, testInfo, `${entry.name}-drawer-details`);
    if (entry.name === "phone") await detailsSummary.tap();
    else {
      await detailsSummary.focus();
      await page.keyboard.press("Enter");
    }
    await expect(details.locator("dd", { hasText: "illustrative_impact" })).toBeHidden();
    expect(await drawer.locator("tr.evidence-row-target").evaluate(el => el.getBoundingClientRect().top), "the cited row stays put through collapse").toBe(rowPositionBefore);

    expect(await transcript.evaluate(el => el.scrollTop), "the transcript never moves while the drawer opens").toBe(transcriptBefore);
    await expect(composer).toHaveValue("multiline draft line one\nline two\nline three");

    await settle(page, 500);
    await evidenceShot(page, testInfo, `${entry.name}-drawer-parity`);

    const scrollRegion = drawer.getByRole("region", { name: "Source rows behind this figure" });
    await expect(scrollRegion).toBeVisible();
    await scrollRegion.focus();
    await expect(scrollRegion).toBeFocused();
    const beforeKeys = await scrollRegion.evaluate(el => el.scrollTop);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => scrollRegion.evaluate(el => el.scrollTop), { message: "arrow keys scroll the region" }).toBeGreaterThan(beforeKeys);
    if (entry.name === "phone") {
      const closeBox = await drawer.getByRole("button", { name: "Close evidence panel" }).boundingBox();
      expect(closeBox && closeBox.height >= 44 && closeBox.width >= 44, "the close target is at least 44px on phone").toBeTruthy();
      const summaryBox = await drawer.locator(".evidence-drawer-provenance summary").first().boundingBox();
      expect(summaryBox && summaryBox.height >= 44, "the lookup arguments target is at least 44px on phone").toBeTruthy();
    }

    if (entry.name === "phone") await drawer.getByRole("button", { name: "Close evidence panel" }).tap();
    else await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden({ timeout: 8_000 });
    await expect(figure).toBeFocused();
    expect(await transcript.evaluate(el => el.scrollTop), "the transcript never moves through close").toBe(transcriptBefore);
    await expect(composer).toHaveValue("multiline draft line one\nline two\nline three");
    await evidenceShot(page, testInfo, `${entry.name}-drawer-closed`);

    const turn = page.locator(".assistant-turn").first();
    const outerSummary = turn.locator("summary", { hasText: "sources" }).first();
    if (entry.name === "phone") await outerSummary.tap();
    else await outerSummary.click();
    const sourceSummary = turn.locator("summary", { hasText: "Illustrative impact" }).first();
    await expect(sourceSummary).toBeVisible();
    if (entry.name === "phone") await sourceSummary.tap();
    else await sourceSummary.click();
    await expect(turn.getByText("illustrative_impact", { exact: true }).first()).toBeVisible();
  });
}
