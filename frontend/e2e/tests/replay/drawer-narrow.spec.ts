import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
}

async function openFigureDrawer(page: import("playwright/test").Page, text: string) {
  const figure = page.locator(".assistant-turn .evidence-figure-link", { hasText: text }).first();
  await expect(figure).toBeVisible({ timeout: 10_000 });
  await figure.evaluate(el => el.scrollIntoView({ block: "center" }));
  await settle(page, 300);
  await figure.click();
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible({ timeout: 8_000 });
  return drawer;
}

async function expectWholeColumns(drawer: import("playwright/test").Locator, targetText: string) {
  const wrap = drawer.locator(".evidence-drawer-tablewrap");
  await expect.poll(async () => wrap.evaluate((el, expected) => {
    const rowEl = el.querySelector("tr.evidence-row-target");
    if (!rowEl) return { ok: false, stage: "missing-row" } as const;
    const cells = Array.from(rowEl.querySelectorAll("td"));
    const wrapRect = el.getBoundingClientRect();
    const pinnedEdge = cells[0].getBoundingClientRect().right;
    const cited = rowEl.querySelector("td.evidence-cell-anchored")?.getBoundingClientRect();
    if (!cited) return { ok: false, stage: "missing-cited" } as const;
    const exposed = cells.slice(1).find(c => c.getBoundingClientRect().right > pinnedEdge + 2);
    if (!exposed) return { ok: false, stage: "missing-exposed" } as const;
    const exposedRect = exposed.getBoundingClientRect();
    const fits = {
      citedWhole: cited.right <= wrapRect.right + 1 && cited.left >= pinnedEdge - 2,
      exposedWhole: exposedRect.left >= pinnedEdge - 2,
    };
    return { ok: fits.citedWhole && fits.exposedWhole && rowEl.textContent?.includes(expected) === true, ...fits } as const;
  }, targetText), { timeout: 8_000, message: "the reveal lands on whole-column boundaries with no partial digits" }).toMatchObject({ ok: true });
}

test("at 320px the 7.2 reveal keeps the points column whole", async ({ page }, testInfo) => {
  await openGenerative(page, 320, 700);
  const drawer = await openFigureDrawer(page, "7.2");
  await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Alex Example · 7.2 assists/game");
  await expectWholeColumns(drawer, "7.2");
  await expect.poll(async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
    const rowEl = el.querySelector("tr.evidence-row-target");
    if (!rowEl) return { ok: false } as const;
    const cells = Array.from(rowEl.querySelectorAll("td"));
    const pinnedEdge = cells[0].getBoundingClientRect().right;
    const partial = cells.slice(1).find(c => {
      const r = c.getBoundingClientRect();
      return r.right > pinnedEdge + 2 && r.left < pinnedEdge - 2;
    });
    return { ok: !partial, cut: partial?.getAttribute("data-col") ?? null } as const;
  }), { timeout: 8_000, message: "no numeric column shows partial digits behind the pinned edge at 320px" }).toMatchObject({ ok: true });
  await settle(page, 400);
  await evidenceShot(page, testInfo, "final-fix-320-assists-whole-points");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("at 430px the 6.4 reveal keeps the assists column whole", async ({ page }, testInfo) => {
  await openGenerative(page, 430, 760);
  const drawer = await openFigureDrawer(page, "6.4");
  await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Rowan Example · 6.4 points/100");
  await expectWholeColumns(drawer, "6.4");
  await expect.poll(async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
    const rowEl = el.querySelector("tr.evidence-row-target");
    if (!rowEl) return { ok: false } as const;
    const cells = Array.from(rowEl.querySelectorAll("td"));
    const pinnedEdge = cells[0].getBoundingClientRect().right;
    const partial = cells.slice(1).find(c => {
      const r = c.getBoundingClientRect();
      return r.right > pinnedEdge + 2 && r.left < pinnedEdge - 2;
    });
    return { ok: !partial, cut: partial?.getAttribute("data-col") ?? null } as const;
  }), { timeout: 8_000, message: "no numeric column shows partial digits behind the pinned edge at 430px" }).toMatchObject({ ok: true });
  await settle(page, 400);
  await evidenceShot(page, testInfo, "final-fix-430-impact-whole-assists");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`long query inputs stay in source details and row 19 stays visible ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const drawer = await openFigureDrawer(page, "6.4");
    await expect(drawer.locator(".evidence-drawer-subtitle")).toContainText("Row 19 of 24");
    const preview = drawer.locator(".evidence-drawer-query");
    await expect(preview).toContainText("Query inputs");
    const previewLines = await preview.evaluate(el => el.getBoundingClientRect().height / (parseFloat(getComputedStyle(el).lineHeight) || 1));
    expect(previewLines, "the fixed header preview never exceeds two lines").toBeLessThanOrEqual(2.2);
    const rowVisible = async () => drawer.locator(".evidence-drawer-tablewrap").evaluate(el => {
      const rowEl = el.querySelector("tr.evidence-row-target");
      if (!rowEl) return false;
      const wrapRect = el.getBoundingClientRect();
      const rowRect = rowEl.getBoundingClientRect();
      const headerBottom = Math.max(...Array.from(el.querySelectorAll("thead th")).map(t => t.getBoundingClientRect().bottom), wrapRect.top);
      return rowRect.top >= headerBottom - 1 && rowRect.bottom <= wrapRect.bottom + 1;
    });
    await expect.poll(rowVisible, { timeout: 8_000, message: "row 19 stays fully visible with long query inputs" }).toBe(true);
    const details = drawer.locator(".evidence-drawer-provenance");
    await details.locator("summary").click();
    await expect(details.locator("dd", { hasText: "Fixture Player 65" }).first()).toBeVisible();
    await expect(details.locator("dt", { hasText: "players" }).first()).toBeVisible();
    await expect.poll(rowVisible, { timeout: 8_000, message: "row 19 stays visible after expanding source details" }).toBe(true);
    await settle(page, 400);
    await evidenceShot(page, testInfo, `final-fix-long-inputs-row19-${entry.name}`);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
}
