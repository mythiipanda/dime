import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`wide tall source tables keep the metric header and row identity visible while scrolling ${entry.name}`, async ({ page }, testInfo) => {
    await openGenerative(page, entry.width, entry.height);
    const chip = page.getByRole("button", { name: /Source 1: Rowan Example, impact/ }).first();
    await expect(chip).toBeVisible({ timeout: 10_000 });
    await chip.evaluate(el => el.scrollIntoView({ block: "center" }));
    await chip.click();
    const follow = page.getByRole("button", { name: /View evidence/ });
    await expect(follow).toBeVisible();
    await follow.click();

    const row = page.locator("[id$='source-fx-wide-row-18']").first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    const cited = row.locator("td.evidence-cited-cell");
    await expect(cited).toHaveCount(1);
    await expect(cited).toHaveText("6.4");

    const wrapper = page.locator("[id$='source-fx-wide']").first().locator(".source-table-wrap");
    await expect(wrapper).toBeVisible();
    const metrics = await wrapper.evaluate(el => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
    expect(metrics.scrollHeight > metrics.clientHeight, "the tall table scrolls inside its own wrapper").toBeTruthy();

    const impactHeader = wrapper.locator("thead th", { hasText: "impact" }).first();
    await expect(impactHeader).toContainText("points/100");

    const transcript = page.locator(".conversation").first();
    await expect.poll(async () => wrapper.evaluate(el => {
      const wrapRect = el.getBoundingClientRect();
      const rowEl = el.querySelector("tbody tr:nth-child(19)");
      const firstCell = rowEl?.querySelector("td");
      const citedCell = rowEl?.querySelector("td.evidence-cited-cell");
      const thEls = Array.from(el.querySelectorAll("thead th"));
      const impactTh = thEls.find(t => t.textContent?.includes("impact"));
      if (!rowEl || !firstCell || !citedCell || !impactTh) return { ok: false, stage: "missing" } as const;
      const rowRect = rowEl.getBoundingClientRect();
      const firstRect = firstCell.getBoundingClientRect();
      const citedRect = citedCell.getBoundingClientRect();
      const thRect = impactTh.getBoundingClientRect();
      const headerBottom = Math.max(...thEls.map(t => t.getBoundingClientRect().bottom), wrapRect.top);
      const fits = {
        rowVisible: rowRect.top >= headerBottom - 1 && rowRect.bottom <= wrapRect.bottom + 1,
        identityWhole: firstRect.left >= wrapRect.left - 1 && firstRect.right <= wrapRect.right + 1,
        headerWhole: thRect.left >= wrapRect.left - 1 && thRect.right <= wrapRect.right + 1 && thRect.top >= wrapRect.top - 1,
        citedWhole: citedRect.left >= wrapRect.left + firstRect.width - 1 && citedRect.right <= wrapRect.right + 1 && citedRect.top >= headerBottom - 1 && citedRect.bottom <= wrapRect.bottom + 1,
      };
      return { ok: fits.rowVisible && fits.identityWhole && fits.headerWhole && fits.citedWhole, ...fits } as const;
    }), { timeout: 8_000, message: "the reveal fits Rowan Example, the complete impact header and the full 6.4 cell inside the wrapper before any manual scrolling" }).toMatchObject({ ok: true });

    await expect.poll(async () => {
      const shell = await transcript.boundingBox();
      const thBox = await impactHeader.boundingBox();
      return shell && thBox ? thBox.y - shell.y : -1;
    }, { timeout: 8_000, message: "the pinned metric header sits below the transcript top fade" }).toBeGreaterThanOrEqual(22);

    await expect.poll(async () => wrapper.evaluate(el => {
      const rowEl = el.querySelector("tbody tr:nth-child(19)");
      if (!rowEl) return { ok: false } as const;
      const cells = Array.from(rowEl.querySelectorAll("td"));
      const pinned = cells[0].getBoundingClientRect();
      const pinnedEdge = pinned.right;
      const exposed = cells.slice(1).find(c => c.getBoundingClientRect().right > pinnedEdge + 2);
      if (!exposed) return { ok: false } as const;
      const rect = exposed.getBoundingClientRect();
      return { ok: rect.left >= pinnedEdge - 2, exposedLeft: rect.left, pinnedEdge } as const;
    }), { timeout: 8_000, message: "the first exposed numeric column clears the pinned edge with no partial digits" }).toMatchObject({ ok: true });

    await expect.poll(async () => {
      const first = await transcript.evaluate(el => el.scrollTop);
      await page.waitForTimeout(200);
      const second = await transcript.evaluate(el => el.scrollTop);
      return Math.abs(second - first);
    }, { timeout: 8_000, message: "the transcript scroll settles before the capture" }).toBeLessThan(1);
    await settle(page, 200);
    await evidenceShot(page, testInfo, `${entry.name}-settled-reveal`);

    await wrapper.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settle(page, 300);
    const deep = await wrapper.evaluate(el => {
      const th = Array.from(el.querySelectorAll("thead th")).find(t => t.textContent?.includes("impact"));
      const rect = th?.getBoundingClientRect();
      const wrapRect = el.getBoundingClientRect();
      return { scrollTop: el.scrollTop, thY: rect?.y ?? -9999, wrapY: wrapRect.y, wrapX: wrapRect.x, wrapW: wrapRect.width };
    });
    expect(deep.scrollTop > 300, "the table scrolls several screens deep inside its wrapper").toBeTruthy();
    expect(Math.abs(deep.thY - deep.wrapY) < 2, "the metric header with units stays pinned at the wrapper top while scrolling several screens down").toBeTruthy();
    const wrapBox = { x: deep.wrapX, y: deep.wrapY, width: deep.wrapW };

    const deepIdentity = wrapper.locator("tbody tr").nth(23).locator("td").first();
    await expect(deepIdentity).toHaveText("Zion Example");
    const identityBox = await deepIdentity.boundingBox();
    expect(identityBox && wrapBox && identityBox.x >= wrapBox.x - 1 && identityBox.x < wrapBox.x + (wrapBox.width / 2), "the row identity stays pinned at the left edge deep in the table").toBeTruthy();

    const firstVisibleIdentity = wrapper.locator("tbody tr").nth(18).locator("td").first();
    const firstIdentityBox = await firstVisibleIdentity.boundingBox();
    const citedBox = await cited.boundingBox();
    expect(firstIdentityBox && citedBox && firstIdentityBox.x < citedBox.x, "the identity column stays left of the far-right cited column").toBeTruthy();

    const longNameRow = wrapper.locator("tbody tr", { hasText: "Marlowe Example-Extralongname" }).first();
    await expect(longNameRow.locator("td").first()).toContainText("Marlowe Example-Extralongname");
    const missingImpact = wrapper.locator("tbody tr").nth(7).locator("td").last();
    await expect(missingImpact).toHaveText("—");

    await settle(page, 400);
    await evidenceShot(page, testInfo, `${entry.name}-sticky-deep-scroll`);
  });
}
