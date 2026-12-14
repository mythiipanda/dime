import type { Page } from "playwright/test";
import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function installBackend(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
}

async function gateFirstStream(page: Page): Promise<{ release: () => void }> {
  const state = { release: () => {} };
  await page.route("**/api/v2/chat/stream**", async route => {
    await new Promise<void>(resolve => { state.release = () => resolve(); });
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: final_answer\ndata: ${JSON.stringify({ text: "replay answer" })}\n\nevent: graph_end\ndata: {}\n\n`,
    });
  });
  return { release: () => state.release() };
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`plain Working line while choosing, settled expanded lookup, automatic collapse ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    const probe = await gateFirstStream(page);
    await page.goto(`/?tab=chat&thread=progress-line-${entry.name}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    await composer.click();
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.pressSequentially("how is the league scoring", { delay: 5 });
    await composer.press("Enter");

    const region = page.locator(".tool-chips").first();
    await expect(region, "progress line renders while streaming").toBeVisible({ timeout: 10_000 });
    await expect(region).toContainText("Working");
    await expect(region, "no duplicate Running status").not.toContainText("Running");
    expect(await region.locator("[aria-expanded]").count(), "no expander before details exist").toBe(0);
    await expect(region, "no placeholder copy anywhere").not.toContainText("choosing which data");
    const composerYBefore = await composer.evaluate(el => el.getBoundingClientRect().y);
    await settle(page);
    await evidenceShot(page, testInfo, `progress-working-${entry.name}`);

    await probe.release();
    await expect(page.getByText("replay answer")).toBeVisible({ timeout: 10_000 });
    expect(await region.locator("[aria-expanded]").count(), "no lookups means no expander after completion either").toBe(0);

    await page.unroute("**/api/v2/chat/stream**");
    await installBackendStub(page);
    await page.addInitScript(() => {
      let holdResolve: (() => void) | null = null;
      let released = false;
      (window as unknown as { __dimeReplayHold: () => Promise<void> }).__dimeReplayHold = () => new Promise<void>(resolve => {
        if (released) { resolve(); return; }
        holdResolve = resolve;
      });
      (window as unknown as { __dimeReplayRelease: () => void }).__dimeReplayRelease = () => {
        released = true;
        if (holdResolve) holdResolve();
      };
    });
    await page.goto(`/?tab=chat&replay=scouting&thread=progress-live-${entry.name}`);
    const liveRegion = page.locator(".tool-chips").first();
    const trigger = liveRegion.locator("[aria-expanded]").first();
    await expect(trigger, "expander appears once a real lookup starts").toBeVisible({ timeout: 20_000 });
    await expect(trigger, "lookup label on the line").toContainText("Looking up data");
    await expect(trigger, "no doubled prefix").not.toContainText("Querying Querying");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");

    await trigger.click();
    await expect(trigger, "tap expands for details").toHaveAttribute("aria-expanded", "true");
    await settle(page, 500);
    const expandedClip = await liveRegion.locator("[aria-hidden]").first().evaluate(el => getComputedStyle(el).clipPath);
    expect(expandedClip === "none" || expandedClip === "inset(0px 0px 0% 0px)" || expandedClip.includes(" 0%"), "details fully settled open, not mid-clip").toBe(true);
    await evidenceShot(page, testInfo, `progress-expanded-${entry.name}`);
    expect(await composer.evaluate(el => el.getBoundingClientRect().y), "composer unmoved with details open").toBe(composerYBefore);

    await page.evaluate(() => (window as unknown as { __dimeReplayRelease: () => void }).__dimeReplayRelease());
    await expect(page.getByRole("button", { name: "Copy answer" }).first(), "turn committed — Copy answer appears").toBeVisible({ timeout: 20_000 });
    await settle(page, 600);
    const doneTrigger = page.locator(".tool-chips [aria-expanded]").first();
    await expect(doneTrigger, "explicit expansion survives the live-to-committed replacement").toHaveAttribute("aria-expanded", "true", { timeout: 10_000 });
    await expect(doneTrigger, "count and duration on one line").toContainText(/1 lookup · \d/);
    expect(await composer.evaluate(el => el.getBoundingClientRect().y), "composer unmoved after completion").toBe(composerYBefore);
    await evidenceShot(page, testInfo, `progress-complete-${entry.name}`);
  });
}

for (const entry of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }, { name: "short-phone", width: 390, height: 667 }]) {
  test(`partial failure surfaces in one line and details open to the failed step ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    await installBackend(page);
    await installBackendStub(page);
    await page.goto(`/?tab=chat&replay=generative&thread=progress-partial-${entry.name}`);
    const trigger = page.locator(".tool-chips [aria-expanded]").first();
    await expect(trigger, "partial-failure summary line").toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Copy answer" }).first(), "turn committed before the settled headline is checked").toBeVisible({ timeout: 30_000 });
    await expect(trigger).toContainText(/web search failed · 5 other lookups completed/i);
    await expect(trigger, "partial failure stays closed by default — the line itself surfaces the gap").toHaveAttribute("aria-expanded", "false");

    await trigger.click();
    await expect(trigger, "details open on demand").toHaveAttribute("aria-expanded", "true");
    await settle(page, 500);
    const failedRow = page.locator('.tool-chips [data-status="fail"]').first();
    await expect(failedRow, "disclosure opens to the failed step").toBeVisible();
    const rowClip = await page.evaluate(() => {
      const failedEl = document.querySelector('.tool-chips [data-status="fail"]');
      if (!(failedEl instanceof HTMLElement)) return null;
      let scroller = failedEl.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement;
      if (!scroller) return null;
      const row = failedEl.getBoundingClientRect();
      const box = scroller.getBoundingClientRect();
      const rows = [...document.querySelectorAll('.tool-chips [data-status]')];
      const firstVisible = rows.find(node => {
        const rect = node.getBoundingClientRect();
        return rect.bottom > box.top + 1;
      });
      const firstRect = firstVisible?.getBoundingClientRect();
      return { rowTop: row.top, rowBottom: row.bottom, boxTop: box.top, boxBottom: box.bottom, firstTop: firstRect?.top ?? null, scrollTop: scroller.scrollTop };
    });
    expect(rowClip, "log clip measurements available").toBeTruthy();
    if (rowClip) {
      expect(rowClip.rowTop >= rowClip.boxTop - 1 && rowClip.rowBottom <= rowClip.boxBottom + 1, `entire failed row inside the log (${rowClip.rowTop}–${rowClip.rowBottom} vs ${rowClip.boxTop}–${rowClip.boxBottom})`).toBe(true);
      if (rowClip.firstTop !== null) expect(rowClip.firstTop >= rowClip.boxTop - 1, `first visible row title not clipped (starts ${rowClip.firstTop} vs box ${rowClip.boxTop})`).toBe(true);
    }
    const clipCheck = await page.evaluate(() => {
      const triggerEl = document.querySelector(".tool-chips [aria-expanded]");
      const failedEl = document.querySelector('.tool-chips [data-status="fail"]');
      const conversation = document.querySelector(".conversation");
      if (!triggerEl || !failedEl || !conversation) return null;
      const triggerBox = triggerEl.getBoundingClientRect();
      const failedBox = failedEl.getBoundingClientRect();
      const convBox = conversation.getBoundingClientRect();
      return {
        triggerRight: triggerBox.right, failedRight: failedBox.right, convRight: convBox.right,
        scrollWidth: conversation.scrollWidth, clientWidth: conversation.clientWidth,
        scrollLeft: conversation.scrollLeft, triggerHeight: triggerBox.height,
      };
    });
    expect(clipCheck, "clipping measurements available").toBeTruthy();
    if (clipCheck) {
      expect(clipCheck.triggerRight <= clipCheck.convRight + 1, `trigger fits inside the transcript (${clipCheck.triggerRight} <= ${clipCheck.convRight})`).toBe(true);
      expect(clipCheck.scrollWidth <= clipCheck.clientWidth + 1, "no horizontal overflow in the transcript").toBe(true);
      expect(clipCheck.scrollLeft, "transcript never shifts horizontally").toBe(0);
      expect(clipCheck.triggerHeight >= 44, `tap target at least 44px (got ${clipCheck.triggerHeight})`).toBe(true);
    }

    await trigger.focus();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("Enter");
    await expect(trigger, "keyboard closes the disclosure").toHaveAttribute("aria-expanded", "false");
    expect(await page.evaluate(() => window.scrollY), "keyboard toggle must not scroll the page").toBe(scrollBefore);
    await page.keyboard.press("Enter");
    await expect(trigger, "keyboard reopens the disclosure").toHaveAttribute("aria-expanded", "true");
    expect(await page.evaluate(() => window.scrollY), "keyboard toggle must not scroll the page").toBe(scrollBefore);
    if (entry.width === 390) {
      await page.locator(".conversation").evaluate(el => { el.scrollTop = 0; });
      await settle(page, 200);
      const fits = await page.evaluate(() => {
        const trigger = document.querySelector(".tool-chips [aria-expanded]");
        const composer = document.querySelector(".composer-input")?.closest("form") ?? document.querySelector(".composer-input");
        const answer = document.querySelector(".conversation .answer-body p, .conversation [data-testid='answer-body'] p, .conversation article p");
        if (!trigger || !composer || !answer) return null;
        const triggerBox = trigger.getBoundingClientRect();
        const composerBox = composer.getBoundingClientRect();
        const answerBox = answer.getBoundingClientRect();
        return { triggerBottom: triggerBox.bottom, answerBottom: answerBox.bottom, composerTop: composerBox.top };
      });
      expect(fits, "failure label and first answer paragraph measurable").toBeTruthy();
      if (fits) {
        expect(fits.triggerBottom <= fits.composerTop, "partial-failure label fits above the composer at the turn start").toBe(true);
        expect(fits.answerBottom <= fits.composerTop, "first answer paragraph fits above the composer at the turn start").toBe(true);
      }
    }
    await settle(page);
    await evidenceShot(page, testInfo, `progress-partial-${entry.name}`);
  });
}
