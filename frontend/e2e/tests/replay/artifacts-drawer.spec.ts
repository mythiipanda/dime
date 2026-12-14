import { expect, installBackendStub, installTheme, settle, test } from "../../support/harness";

async function openGenerative(page: import("playwright/test").Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installBackendStub(page);
  await installTheme(page, "light");
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Copy answer" })).toBeVisible({ timeout: 30_000 });
}

test("mobile artifacts drawer keeps its target onscreen and contains and restores focus", async ({ page }) => {
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await expect(strip).toBeVisible({ timeout: 10_000 });
  const box = await strip.boundingBox();
  expect(box, "the strip target exists").toBeTruthy();
  expect(box!.width, "the strip target is the full 44px").toBeGreaterThanOrEqual(44);
  expect(box!.x + box!.width, "the full strip target is onscreen at 390px").toBeLessThanOrEqual(390);

  const transcript = page.locator(".conversation").first();
  const scrollBefore = await transcript.evaluate(el => el.scrollTop);
  await page.getByRole("textbox").first().fill("hold this draft");

  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer, "Enter opens the drawer").toBeVisible({ timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => document.activeElement?.closest(".rail-drawer") !== null), "focus moves inside the drawer").toBe(true);

  for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
  await expect.poll(async () => page.evaluate(() => document.activeElement?.closest(".rail-drawer") !== null), "thirty tabs keep focus contained inside the drawer").toBe(true);

  await page.keyboard.press("Escape");
  await expect(drawer, "Escape closes the drawer").toHaveCount(0, { timeout: 5_000 });
  await expect(strip, "Escape returns focus to the strip trigger").toBeFocused();
  await expect(page.getByRole("textbox").first(), "the draft survives dismissal").toHaveValue("hold this draft");
  const scrollAfter = await transcript.evaluate(el => el.scrollTop);
  expect(scrollAfter, "the transcript scroll survives dismissal").toBe(scrollBefore);

  await strip.click();
  await expect(drawer, "tap reopens the drawer").toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(strip, "the touch path also returns focus to the strip").toBeFocused();
});

test("desktop artifacts panel is unchanged and renders no drawer", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  await expect(page.locator(".artifact-rail"), "the desktop rail panel still renders").toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".rail-drawer"), "the drawer never renders on desktop").toHaveCount(0);
});

test("selecting an artifact moves focus to it after the drawer closes 390px", async ({ page }) => {
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await expect(strip).toBeVisible({ timeout: 10_000 });
  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative scouting memo" }).click();
  await expect(drawer, "the drawer closes on selection").toHaveCount(0, { timeout: 5_000 });
  const heading = page.getByRole("heading", { name: "Offense" }).first();
  await expect(heading, "the memo heading is settled visible after the jump").toBeVisible({ timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => window.scrollY), "the window stays put through the jump").toBe(0);
  const focusState = await page.evaluate(() => {
    const el = document.activeElement;
    return {
      anchored: el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor"),
      name: el?.getAttribute("aria-label") ?? "",
    };
  });
  expect(focusState.anchored, "focus sits on the memo anchor after the drawer closes").toBeTruthy();
  expect(focusState.name, "the anchor is named by the artifact title").toBe("Illustrative scouting memo");
  const transcript = page.locator(".conversation").first();
  await expect.poll(async () => transcript.evaluate((el) => {
    const title = [...el.querySelectorAll("[data-artifact-anchor]")].find(node => node.textContent?.includes("Illustrative scouting memo"));
    if (!(title instanceof HTMLElement)) return false;
    const rect = title.getBoundingClientRect();
    const wrap = el.getBoundingClientRect();
    return rect.top >= wrap.top && rect.top < wrap.bottom;
  }), "the memo sits inside the unfaded transcript window").toBe(true);
  await page.keyboard.press("Tab");
  await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), "the next Tab reaches the memo pin action").toBe("Pin Illustrative scouting memo to a board");
});

test("selecting an artifact by touch moves focus 390px", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  const headerBefore = await page.locator("header").first().boundingBox();
  await strip.tap();
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative player snapshot" }).tap();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Illustrative player snapshot");
  }), "a real tap lands focus on the selected artifact").toBe(true);
  expect(await page.evaluate(() => window.scrollY), "the window never scrolls for an artifact jump").toBe(0);
  const headerAfter = await page.locator("header").first().boundingBox();
  expect(headerAfter?.y, "the app header keeps its position").toBe(headerBefore?.y);
  await context.close();
});

test("focus transfer holds under reduced motion 390px", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openGenerative(page, 390, 844);
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await strip.focus();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".rail-drawer");
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Fictional 40+ point, 5+ block games since 2020" }).click();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Fictional 40+ point");
  }), "focus transfer is identical under reduced motion, long titles included").toBe(true);
});

test("escape dismisses one layer at a time — menu then rail 1440px", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  const panel = page.locator(".artifact-rail");
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const menuTrigger = panel.getByRole("button", { name: "Actions for Illustrative cap scenario" });
  await menuTrigger.click();
  await expect(page.getByRole("button", { name: "Copy artifact data" }), "menu opens").toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Copy artifact data" }), "first Escape closes only the menu").toHaveCount(0);
  await expect(panel, "the rail survives the first Escape").toBeVisible();
  await expect(menuTrigger, "focus returns to the same Actions button").toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel, "second Escape dismisses the rail").toHaveCount(0);
  const strip = page.locator(".rail-strip-open");
  await expect(strip, "focus lands on the newly mounted strip").toBeFocused({ timeout: 5_000 });
});

test("rail rows keyed by identity keep focus visible through commit 1440px", async ({ page }) => {
  await installReplayHold(page);
  await installBackendStub(page);
  await installTheme(page, "dark");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  const panel = page.locator(".artifact-rail");
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await waitStreamHeld(page);
  const player = panel.locator(".rail-item-main", { hasText: "Illustrative player snapshot" });
  await player.focus();
  await page.keyboard.press("Enter");
  await expect(player, "player expands in place").toHaveAttribute("aria-expanded", "true");
  const team = panel.locator(".rail-item-main", { hasText: "Illustrative team snapshot" });
  for (let i = 0; i < 60; i += 1) {
    if (await team.evaluate(el => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(team, "Tab reaches the team row").toBeFocused();
  await page.keyboard.press("Enter");
  await expect(team, "team expands").toHaveAttribute("aria-expanded", "true");
  const focusInRail = async () => page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !el.closest(".artifact-rail")) return { inRail: false, top: 0, bottom: 0, railTop: 0, railBottom: 0 };
    const row = el.getBoundingClientRect();
    const rail = document.querySelector(".artifact-rail")!.getBoundingClientRect();
    return { inRail: true, top: row.top, bottom: row.bottom, railTop: rail.top, railBottom: rail.bottom };
  });
  const beforeRelease = await focusInRail();
  expect(beforeRelease.inRail, "focus stays inside the rail after Enter").toBe(true);
  expect(beforeRelease.top >= beforeRelease.railTop - 1 && beforeRelease.bottom <= beforeRelease.railBottom + 1, `focused row fully inside the rail bounds (row ${beforeRelease.top}–${beforeRelease.bottom} vs rail ${beforeRelease.railTop}–${beforeRelease.railBottom})`).toBe(true);

  await releaseReplay(page);
  await expect(page.getByRole("button", { name: "Copy answer" }).first(), "turn commits").toBeVisible({ timeout: 20_000 });
  await settle(page, 600);
  const afterCommit = await focusInRail();
  expect(afterCommit.inRail, "focus survives the live-to-committed replacement on the identity-keyed row").toBe(true);
  expect(afterCommit.top >= afterCommit.railTop - 1 && afterCommit.bottom <= afterCommit.railBottom + 1, `focused row still fully visible after commit (row ${afterCommit.top}–${afterCommit.bottom} vs rail ${afterCommit.railTop}–${afterCommit.railBottom})`).toBe(true);
  expect(await page.evaluate(() => window.scrollY), "the window never scrolls").toBe(0);
});

test("desktop inline jumps move focus without disturbing expansion 1440px", async ({ page }) => {
  await openGenerative(page, 1440, 900);
  const panel = page.locator(".artifact-rail");
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const tableItem = panel.locator(".rail-item-main", { hasText: "Illustrative shortlist" });
  await tableItem.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Illustrative shortlist");
  }), "a desktop inline jump lands focus on the artifact").toBe(true);
  const expandedMemo = panel.locator(".rail-item-main", { hasText: "Illustrative scouting memo" });
  await expandedMemo.click();
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.closest(".artifact-rail") !== null;
  }), "desktop expansion keeps focus inside the rail instead of jumping").toBe(true);
  await expect(panel, "the desktop panel stays open through the jump").toBeVisible();
  expect(await page.evaluate(() => window.scrollY), "the desktop window never scrolls").toBe(0);
});


async function installReplayHold(page: import("playwright/test").Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __dimeReplayHold?: () => Promise<void> | void; __dimeReplayRelease?: () => void };
    const state = { released: false, waiters: [] as (() => void)[] };
    w.__dimeReplayHold = () => state.released ? undefined : new Promise<void>(resolve => state.waiters.push(resolve));
    w.__dimeReplayRelease = () => {
      state.released = true;
      state.waiters.splice(0).forEach(resolve => resolve());
    };
  });
}

async function releaseReplay(page: import("playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __dimeReplayRelease?: () => void };
    w.__dimeReplayRelease?.();
  });
}


async function waitStreamHeld(page: import("playwright/test").Page) {
  const transcript = page.locator(".conversation").first();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const first = await transcript.evaluate(el => el.scrollHeight);
    await page.waitForTimeout(400);
    const second = await transcript.evaluate(el => el.scrollHeight);
    if (first === second && first > 0) return;
  }
  throw new Error("the replay stream never settled into the hold");
}

function probeReadingElement(page: import("playwright/test").Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector(".conversation");
    if (!(scroller instanceof HTMLElement)) return null;
    const scrollerRect = scroller.getBoundingClientRect();
    for (const el of Array.from(scroller.querySelectorAll("p, h1, h2, h3, h4, li, td, [data-artifact-anchor]"))) {
      if (!(el instanceof HTMLElement)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height === 0) continue;
      if (rect.bottom > scrollerRect.top + 22 && rect.top < scrollerRect.bottom) {
        return { tag: el.tagName, text: (el.textContent ?? "").trim().slice(0, 120), offset: rect.top - scrollerRect.top };
      }
    }
    return null;
  });
}


function measureReadingElementOffset(page: import("playwright/test").Page, reading: { tag: string; text: string }) {
  return page.evaluate(({ tag, text }) => {
    const scroller = document.querySelector(".conversation");
    if (!(scroller instanceof HTMLElement)) return null;
    const match = Array.from(scroller.querySelectorAll("p, h1, h2, h3, h4, li, td, [data-artifact-anchor]")).find(node => node instanceof HTMLElement && node.tagName === tag && (node.textContent ?? "").trim().slice(0, 120) === text);
    if (!(match instanceof HTMLElement)) return null;
    return match.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }, { tag: reading.tag, text: reading.text });
}

test("back to reading restores the original line after two jumps and a streamed update 390px touch", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await installBackendStub(page);
  await installTheme(page, "light");
  await installReplayHold(page);
  await page.goto("/?tab=chat&replay=generative");
  const strip = page.getByRole("button", { name: /Show artifacts panel/ });
  await expect(strip, "the strip appears while the stream is still running").toBeVisible({ timeout: 20_000 });
  const drawer = page.locator(".rail-drawer");
  const copyAnswer = page.getByRole("button", { name: "Copy answer" });
  const transcript = page.locator(".conversation").first();
  await waitStreamHeld(page);
  await page.locator(".composer-input").fill("hold this draft");
  await transcript.evaluate(el => { el.scrollTop = 835; });
  await page.waitForTimeout(150);
  const readingBefore = await probeReadingElement(page);
  expect(readingBefore, "a readable element anchors the reading position").toBeTruthy();

  await strip.tap();
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative scouting memo" }).tap();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  expect(await copyAnswer.count(), "the stream is still running at the first jump").toBe(0);
  const backToReading = page.getByRole("button", { name: "Back to reading" });
  await expect(backToReading, "Back to reading appears after the first inline jump").toBeVisible({ timeout: 5_000 });

  await strip.tap();
  await expect(drawer).toBeVisible({ timeout: 5_000 });
  await drawer.locator(".rail-item-main", { hasText: "Illustrative player snapshot" }).tap();
  await expect(drawer).toHaveCount(0, { timeout: 5_000 });
  await expect(backToReading, "the origin survives consecutive selections").toBeVisible();

  await releaseReplay(page);
  await expect(copyAnswer, "the streamed update completes before returning").toBeVisible({ timeout: 30_000 });
  const returnAt = Date.now();
  await backToReading.tap();
  await expect.poll(async () => {
    if (!readingBefore) return Number.POSITIVE_INFINITY;
    const offset = await measureReadingElementOffset(page, readingBefore);
    return offset === null ? Number.POSITIVE_INFINITY : Math.abs(offset - readingBefore.offset);
  }, "the same readable element returns to its viewport offset within 2px").toBeLessThanOrEqual(2);
  await expect(strip, "focus returns to the initiating strip on mobile").toBeFocused();
  await expect(strip, "the focused strip is visible").toBeInViewport();
  expect(await page.evaluate(() => window.scrollY), "the window never scrolls").toBe(0);
  await expect(page.locator(".composer-input"), "the draft is unchanged").toHaveValue("hold this draft");

  const untilUserScroll = 880 - (Date.now() - returnAt);
  if (untilUserScroll > 0) await page.waitForTimeout(untilUserScroll);
  const preWheel = await transcript.evaluate(el => el.scrollTop);
  await page.mouse.move(195, 400);
  await page.mouse.wheel(0, 260);
  await page.waitForTimeout(120);
  const userScroll = await transcript.evaluate(el => el.scrollTop);
  expect(Math.abs(userScroll - preWheel), "the user scroll leaves the reading position behind").toBeGreaterThan(40);
  const untilAfterCorrections = 1520 - (Date.now() - returnAt);
  if (untilAfterCorrections > 0) await page.waitForTimeout(untilAfterCorrections);
  const heldScroll = await transcript.evaluate(el => el.scrollTop);
  expect(Math.abs(heldScroll - userScroll), "the user's scroll position holds past the last correction window").toBeLessThanOrEqual(2);
  await context.close();
});

test("back to reading restores the original line across a streamed update 1440px keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackendStub(page);
  await installTheme(page, "light");
  await installReplayHold(page);
  await page.goto("/?tab=chat&replay=generative");
  const panel = page.locator(".artifact-rail");
  const timeline = panel.locator(".rail-item-main", { hasText: "Fictional 40+ point, 5+ block games since 2020" });
  await expect(timeline, "both jump targets stream in before the hold").toBeVisible({ timeout: 20_000 });
  const shortlist = panel.locator(".rail-item-main", { hasText: "Illustrative shortlist" });
  const copyAnswer = page.getByRole("button", { name: "Copy answer" });
  const transcript = page.locator(".conversation").first();
  await waitStreamHeld(page);
  await page.locator(".composer-input").fill("draft keeps its text");
  await transcript.evaluate(el => { el.scrollTop = 595; });
  await page.waitForTimeout(150);
  const readingBefore = await probeReadingElement(page);
  expect(readingBefore, "a readable element anchors the reading position").toBeTruthy();

  await shortlist.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Illustrative shortlist");
  }), "the first keyboard jump lands focus on the shortlist").toBe(true);
  expect(await copyAnswer.count(), "the stream is still running at the first jump").toBe(0);

  await timeline.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Fictional 40+ point");
  }), "the second keyboard jump lands focus on the timeline").toBe(true);

  await releaseReplay(page);
  await expect(copyAnswer, "the streamed update finishes before returning").toBeVisible({ timeout: 30_000 });
  const backToReading = page.getByRole("button", { name: "Back to reading" });
  await expect(backToReading, "Back to reading survives the live-to-committed replacement").toBeVisible({ timeout: 5_000 });
  await backToReading.focus();
  const returnAt = Date.now();
  await page.keyboard.press("Enter");
  await expect.poll(async () => {
    if (!readingBefore) return Number.POSITIVE_INFINITY;
    const offset = await measureReadingElementOffset(page, readingBefore);
    return offset === null ? Number.POSITIVE_INFINITY : Math.abs(offset - readingBefore.offset);
  }, "the same readable element returns to its viewport offset within 2px after the committed replacement").toBeLessThanOrEqual(2);
  await expect.poll(async () => page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return false;
    if (!el.hasAttribute("data-rail-item") || !(el.textContent ?? "").includes("Illustrative shortlist")) return false;
    const rail = el.closest(".artifact-rail");
    if (!(rail instanceof HTMLElement)) return false;
    const rect = el.getBoundingClientRect();
    const railRect = rail.getBoundingClientRect();
    return rect.top >= railRect.top && rect.bottom <= railRect.bottom;
  }), "focus returns to the initiating rail item, fully revealed inside the rail").toBe(true);
  expect(await page.evaluate(() => window.scrollY), "the window never scrolls").toBe(0);
  await expect(page.locator(".composer-input"), "the draft is unchanged").toHaveValue("draft keeps its text");
  await expect(panel, "the panel stays open").toBeVisible();

  const untilJump = 880 - (Date.now() - returnAt);
  if (untilJump > 0) await page.waitForTimeout(untilJump);
  const jumpLatest = page.getByRole("button", { name: "Jump to latest" });
  await expect(jumpLatest, "Jump to latest stays available beside Back to reading").toBeVisible();
  await jumpLatest.click();
  await expect.poll(async () => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop), "Jump to latest reaches the bottom").toBeLessThan(4);
  const bottomScroll = await transcript.evaluate(el => el.scrollTop);
  const untilAfterCorrections = 1520 - (Date.now() - returnAt);
  if (untilAfterCorrections > 0) await page.waitForTimeout(untilAfterCorrections);
  const heldScroll = await transcript.evaluate(el => el.scrollTop);
  expect(Math.abs(heldScroll - bottomScroll), "the jump to latest holds past the last correction window").toBeLessThanOrEqual(2);
});
