import { evidenceShot, expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function openGenerativeReplay(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
  const link = page.locator(".assistant-turn .evidence-figure-link").first();
  await expect(link).toBeVisible({ timeout: 10_000 });
  return link;
}

async function answerNodeCount(page: import("playwright/test").Page): Promise<number> {
  return page.locator(".assistant-turn .answer-markdown").count();
}

test("figure link opens the evidence drawer at the exact source row and closing restores focus", async ({ page }, testInfo) => {
  const link = await openGenerativeReplay(page, 1440, 900);
  await expect(link).toHaveText("24.6");
  const beforeCount = await answerNodeCount(page);
  const beforeText = await page.locator(".assistant-turn .answer-markdown").first().textContent();
  await link.click();
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible();
  await expect(page.locator(".evidence-drawer-backdrop")).toHaveCount(1);
  await expect(drawer).toHaveCount(1);
  const targetRow = drawer.locator("tr[data-evidence-row=target]");
  await expect(targetRow).toBeVisible();
  await expect(targetRow.locator("td[data-col=pts]")).toHaveText("24.6");
  await expect(targetRow.locator("td[data-col=player]")).toHaveText("Alex Example");
  await expect(drawer.locator("td[data-evidence-cell=target]")).toHaveCount(1);
  await expect(drawer.locator("td[data-evidence-cell=target]")).toHaveText("24.6");
  await expect(drawer.locator("td.evidence-cell-anchored")).toHaveCount(1);
  expect(await targetRow.locator("td[data-col=player]").evaluate(node => getComputedStyle(node).position)).toBe("sticky");
  await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Alex Example · 24.6 points/game");
  await expect(drawer.locator(".evidence-drawer-subtitle")).toContainText("Row 1 of 3");
  await expect(drawer.locator(".evidence-drawer-query")).toContainText("Query inputs");
  await expect(drawer.locator(".evidence-drawer-query")).toContainText("stat: pts");
  const beforeScroll = await page.locator(".conversation").first().evaluate(node => node.scrollTop);
  const rowBox = await targetRow.boundingBox();
  const viewport = page.viewportSize();
  expect(rowBox && viewport && rowBox.y >= 0 && rowBox.y < viewport.height).toBeTruthy();
  await settle(page, 150);
  await evidenceShot(page, testInfo, "desktop-drawer-open");
  const secondOpen = page.locator(".assistant-turn .evidence-figure-link").first();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(secondOpen).toBeFocused();
  expect(await answerNodeCount(page)).toBe(beforeCount);
  expect(await page.locator(".assistant-turn .answer-markdown").first().textContent()).toBe(beforeText);
  expect(await page.locator(".conversation").first().evaluate(node => node.scrollTop)).toBe(beforeScroll);
  await evidenceShot(page, testInfo, "desktop-after-close");
  await page.keyboard.press("Enter");
  await expect(drawer).toBeVisible();
  await expect(page.locator(".evidence-drawer")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page.locator(".assistant-turn .evidence-figure-link").first()).toBeFocused();
});

test("evidence drawer is full-screen on a 390px phone and keyboard-complete", async ({ page }, testInfo) => {
  const link = await openGenerativeReplay(page, 390, 844);
  link.scrollIntoViewIfNeeded();
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible();
  const box = await drawer.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(389);
  const targetRow = drawer.locator("tr[data-evidence-row=target]");
  await expect(targetRow).toBeVisible();
  await settle(page, 150);
  await evidenceShot(page, testInfo, "mobile-drawer-open");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page.locator(".assistant-turn .evidence-figure-link").first()).toBeFocused();
  await evidenceShot(page, testInfo, "mobile-after-close");
});

test("evidence drawer scrolls the backing cell into horizontal view at 390px", async ({ page }, testInfo) => {
  await openGenerativeReplay(page, 390, 844);
  const assistLink = page.locator(".assistant-turn .evidence-figure-link", { hasText: "7.2" }).first();
  await expect(assistLink).toBeVisible({ timeout: 10_000 });
  await assistLink.scrollIntoViewIfNeeded();
  await assistLink.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible();
  const lastHeader = drawer.locator("thead th").last();
  await expect(lastHeader).toContainText("ast");
  const cell = drawer.locator("td[data-evidence-cell=target]");
  await expect(cell).toHaveText("7.2");
  await expect(drawer.locator(".evidence-drawer-title")).toHaveText("Alex Example · 7.2 assists/game");
  const wrap = drawer.locator(".evidence-drawer-tablewrap");
  await expect
    .poll(async () => wrap.evaluate(node => node.scrollLeft), { timeout: 5_000 })
    .toBeGreaterThan(0);
  expect(await wrap.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  const cellBox = await cell.boundingBox();
  const wrapBox = await wrap.boundingBox();
  expect(cellBox && wrapBox && cellBox.x >= wrapBox.x - 1 && cellBox.x + cellBox.width <= wrapBox.x + wrapBox.width + 1).toBeTruthy();
  await settle(page, 150);
  await evidenceShot(page, testInfo, "mobile-drawer-last-column");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page.locator(".assistant-turn .evidence-figure-link", { hasText: "7.2" }).first()).toBeFocused();
});

test("closing the drawer returns focus to the exact second instance of a repeated figure", async ({ page }) => {
  await openGenerativeReplay(page, 1440, 900);
  const repeats = page.locator(".assistant-turn .evidence-figure-link", { hasText: "24.6" });
  await expect(repeats).toHaveCount(2);
  const firstKey = await repeats.nth(0).getAttribute("data-figure-key");
  const secondKey = await repeats.nth(1).getAttribute("data-figure-key");
  expect(firstKey).toBeTruthy();
  expect(secondKey).toBeTruthy();
  expect(secondKey).not.toBe(firstKey);
  await repeats.nth(1).click();
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(repeats.nth(1)).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-figure-key"))).toBe(secondKey);
});

test("focus restoration survives the live-to-committed turn replacement", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.addInitScript(() => {
    const w = window as unknown as { __dimeReplayHold?: () => Promise<void> | void; __dimeReplayRelease?: () => void };
    const state = { released: false, waiters: [] as (() => void)[] };
    w.__dimeReplayHold = () => state.released ? undefined : new Promise<void>(resolve => state.waiters.push(resolve));
    w.__dimeReplayRelease = () => {
      state.released = true;
      state.waiters.splice(0).forEach(resolve => resolve());
    };
  });
  await page.goto("/?tab=chat&replay=generative");
  const liveTurn = page.locator(".assistant-turn[aria-label='Dime response']");
  const liveRepeats = liveTurn.locator(".evidence-figure-link", { hasText: "24.6" });
  await expect(liveRepeats).toHaveCount(2, { timeout: 20_000 });
  const liveKey = await liveRepeats.nth(1).getAttribute("data-figure-key");
  expect(liveKey).toBeTruthy();
  await liveRepeats.nth(1).click();
  const drawer = page.locator(".evidence-drawer");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy answer" })).toHaveCount(0);
  await page.evaluate(() => {
    const w = window as unknown as { __dimeReplayRelease?: () => void };
    w.__dimeReplayRelease?.();
  });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 20_000 });
  await expect(liveTurn).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const committedRepeats = page.locator(".assistant-turn .evidence-figure-link", { hasText: "24.6" });
  await expect(committedRepeats).toHaveCount(2);
  await expect(committedRepeats.nth(1)).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-figure-key"))).toBe(liveKey);
  expect(await committedRepeats.nth(0).evaluate(node => node === document.activeElement)).toBe(false);
});
