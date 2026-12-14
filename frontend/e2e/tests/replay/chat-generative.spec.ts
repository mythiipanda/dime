import type { Page } from "playwright/test";
import { artifactByTitle, evidenceShot, expect, installBackendStub, installTheme, settle, screenshotsEnabled, test, type ThemeName } from "../../support/harness";

async function expandRailItemIfPresent(page: Page, title: string): Promise<void> {
  const item = page.locator(".rail-item").filter({ has: page.locator(".rail-item-title").filter({ hasText: title }) }).first();
  if (await item.count() === 0) return;
  const main = item.locator(".rail-item-main").first();
  if (await main.getAttribute("aria-expanded") !== "true") {
    await main.click();
    await expect(main, "selecting the artifact opens its details on demand").toHaveAttribute("aria-expanded", "true");
  }
}

const matrix: { name: string; width: number; height: number; theme: ThemeName }[] = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "desktop-dark", width: 1440, height: 900, theme: "dark" },
  { name: "mobile-light", width: 390, height: 844, theme: "light" },
  { name: "mobile-dark", width: 390, height: 844, theme: "dark" },
];

const expectedArtifacts = [
  "Illustrative player snapshot",
  "Illustrative scoring trend",
  "Illustrative cap-space leaderboard",
  "Illustrative percentile profile",
  "Illustrative shortlist",
  "Illustrative head-to-head",
  "Illustrative usage vs efficiency",
  "Fictional 40+ point, 5+ block games since 2020",
  "Illustrative shot profile",
  "Illustrative team snapshot",
  "Illustrative scouting memo",
];

test("chat replay removes artifact motion under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=chat&replay=generative");
  await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 20_000 });
  await expect(artifactByTitle(page, "Illustrative player snapshot")).toBeVisible({ timeout: 10_000 });
  const actions = page.locator(".artifact-actions").first();
  await expect(actions).toBeAttached();
  const duration = await actions.evaluate(node => getComputedStyle(node).transitionDuration);
  expect(["0s", ""]).toContain(duration);
});

for (const entry of matrix) {
  test(`chat replay renders artifacts ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installBackendStub(page);
    await installTheme(page, entry.theme);
    await page.goto("/?tab=chat&replay=generative");
    await expect(page.getByText("Development replay · illustrative data, not live analysis")).toBeVisible();
    await expect(page.getByText("Generative answer fixture").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Fictional players and values/).first()).toBeVisible();
    for (const title of expectedArtifacts) await expect(artifactByTitle(page, title)).toBeVisible();
    await expect(page.getByText("Illustrative compiled report").first()).toBeVisible();
    await expect(page.getByLabel("Send message")).toBeVisible({ timeout: 20_000 });
    await settle(page);
    await evidenceShot(page, testInfo, "final-viewport");
    if (screenshotsEnabled()) await expect(page).toHaveScreenshot(`chat-generative-${entry.name}.png`);
    await expandRailItemIfPresent(page, "Illustrative player snapshot");
    const card = artifactByTitle(page, "Illustrative player snapshot");
    const section = card.getByTestId("card-section").first();
    await expect(section.getByText("Points per 100 possessions vs. average"), "the shared floorprint unit shows once above the group despite the missing offense value").toHaveCount(1);
    await expect(section.getByText("points_per_100_vs_average"), "the raw unit id never renders in the section").toHaveCount(0);
    await expect(section.locator("dd", { hasText: /^\+4\.2$/ }), "the present floorprint value renders signed").toBeVisible();
    await expect(section.locator("dd span[aria-label='Not available']").first(), "the missing offense value renders the missing marker inside the group").toBeVisible();
    await expect(section.locator("dd", { hasText: /^0\.0$/ }), "the zero defense value renders 0.0 inside the group").toBeVisible();
    await expect(section.getByText("62%"), "lineup reliability renders as a percent").toBeVisible();
    await expect(section.getByText("fraction_0_1"), "the raw fraction unit never renders in the section").toHaveCount(0);
    await expect(section.getByText("Possession RAPM"), "the lineup input is humanized").toBeVisible();
    await expect(section.getByText("possession_rapm"), "the raw machine id never renders in the section").toHaveCount(0);
    const seasonHits = card.getByText("Illustrative season");
    const seasonVisible = await seasonHits.evaluateAll(nodes => nodes.filter(node => {
      const rect = node.getBoundingClientRect();
      let el: Element | null = node;
      while (el) {
        if (el instanceof HTMLDetailsElement && !el.open) return false;
        el = el.parentElement;
      }
      return rect.width > 0 && rect.height > 0;
    }).length);
    expect(seasonVisible, "the season shows exactly once in the visible card copy").toBe(1);
    await expect(card.getByText("Values come directly from the cited source rows. Dime has not independently verified them."), "the verification caveat survives without repeated source copy").toBeVisible();
    await expect(section.getByText("Warehouse"), "the warehouse-backed section is labeled since the card source is undeclared").toBeVisible();

    if (entry.width === 390) {
      const fit = await section.evaluate(el => {
        el.scrollIntoView({ block: "center" });
        const transcript = document.querySelector(".conversation")?.getBoundingClientRect();
        const heading = Array.from(el.querySelectorAll("p, dt, dd, div")).find(node => node.textContent === "Points per 100 possessions vs. average")?.getBoundingClientRect();
        const input = Array.from(el.querySelectorAll("dd")).find(node => node.textContent === "Possession RAPM")?.getBoundingClientRect();
        return transcript && heading && input ? { headingTop: heading.top, inputBottom: input.bottom, top: transcript.top, bottom: transcript.bottom } : null;
      });
      expect(fit, "the floorprint section exists with its heading and lineup input").toBeTruthy();
      if (fit) expect(fit.headingTop >= fit.top + 22 && fit.inputBottom <= fit.bottom, "the section heading through Possession RAPM fits inside the unfaded transcript before capture").toBeTruthy();
    }
    await card.scrollIntoViewIfNeeded();
    await settle(page, 120);
    if (screenshotsEnabled()) await expect(card).toHaveScreenshot(`player-card-${entry.name}.png`);

    const inspectButton = card.getByRole("button", { name: "Inspect source values" });
    const transcript = page.locator(".conversation");
    await inspectButton.click();
    await expect(page.getByText("4.23 · points_per_100_vs_average"), "raw values and units stay in Inspect source values").toBeVisible({ timeout: 5_000 });
    const scrollBefore = await transcript.evaluate(el => el.scrollTop);
    await expect(page.getByText("0.62 · fraction_0_1")).toBeVisible();
    await expect(page.getByText(/possession_rapm/).first()).toBeVisible();
    const inspect = page.getByTestId("inspect-scroll");
    await expect(inspect.getByText("Floorprint", { exact: true }), "readable metric labels pair with raw columns").toBeVisible();
    await expect(inspect.getByText("floorprint_offense"), "raw column ids stay visible").toBeVisible();
    await expect(inspect.getByText(/unbrokenunitidentifierx{40,}/), "the long unbroken unit id renders").toBeVisible();
    await expect(inspect.getByText(/source designimpactfixturex{40,}/), "the long unbroken section reference renders").toBeVisible();
    const noOverflow = await inspect.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(noOverflow.scrollWidth <= noOverflow.clientWidth + 1, `long unbroken ids and references wrap instead of overflowing (scrollWidth ${noOverflow.scrollWidth} <= clientWidth ${noOverflow.clientWidth})`).toBeTruthy();
    await inspect.focus();
    for (let i = 0; i < 30; i += 1) await page.keyboard.press("ArrowDown");
    const lastRow = inspect.getByText("lineup_reliability");
    await expect(lastRow, "the last source row is reachable by keyboard scrolling").toBeInViewport({ timeout: 5_000 });
    const keyboardFullRow = await inspect.evaluate(el => {
      const row = Array.from(el.querySelectorAll("dt span")).find(node => node.textContent === "lineup_reliability")?.closest("div");
      if (!row) return null;
      const r = row.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, boxTop: box.top, boxBottom: box.bottom };
    });
    expect(keyboardFullRow, "the last row exists").toBeTruthy();
    if (keyboardFullRow) expect(keyboardFullRow.top >= keyboardFullRow.boxTop && keyboardFullRow.bottom <= keyboardFullRow.boxBottom, "the full last row sits inside the popover after keyboard scrolling").toBeTruthy();
    await inspect.evaluate(el => { el.scrollTop = 0; });
    const swipe = await inspect.evaluate(el => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: swipe.x, y: swipe.y }] });
    for (let step = 1; step <= 20; step += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: swipe.x, y: swipe.y - step * 45 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => inspect.evaluate(el => el.scrollTop), { timeout: 5_000 }).toBeGreaterThan(0);
    const touchFullRow = await inspect.evaluate(el => {
      const row = Array.from(el.querySelectorAll("dt span")).find(node => node.textContent === "lineup_reliability")?.closest("div");
      if (!row) return null;
      const r = row.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, boxTop: box.top, boxBottom: box.bottom, scrollTop: el.scrollTop, max: el.scrollHeight - el.clientHeight };
    });
    expect(touchFullRow, "the last row exists after the touch swipe").toBeTruthy();
    if (touchFullRow) expect(touchFullRow.top >= touchFullRow.boxTop && touchFullRow.bottom <= touchFullRow.boxBottom, "the full last row sits inside the popover after the touch swipe").toBeTruthy();
    await page.keyboard.press("Escape");
    await expect(inspectButton, "Escape returns focus to the Inspect button").toBeFocused();
    const scrollAfter = await transcript.evaluate(el => el.scrollTop);
    expect(scrollAfter, "the transcript does not move through inspect and Escape").toBe(scrollBefore);
    await inspectButton.click();
    const reopened = page.getByTestId("inspect-scroll");
    await expect(reopened.getByText("Source values", { exact: true }), "the popover title is visible at the top on reopen").toBeVisible({ timeout: 5_000 });
    const reopenedScroll = await reopened.evaluate(el => el.scrollTop);
    expect(reopenedScroll, "the popover reopens at scrollTop 0").toBe(0);
    await page.keyboard.press("Escape");

    await expandRailItemIfPresent(page, "Illustrative team snapshot");
    const teamCard = artifactByTitle(page, "Illustrative team snapshot");
    const teamInspectButton = teamCard.getByRole("button", { name: "Inspect source values" });
    await teamInspectButton.click();
    const teamInspect = page.getByTestId("inspect-scroll");
    await expect(teamInspect.getByText("Source row"), "the team card uses the one-based Source row label").toBeVisible({ timeout: 5_000 });
    await expect(teamInspect.getByText("zero-based"), "no zero-based copy remains").toHaveCount(0);
    await expect(teamInspect.getByText("Wins", { exact: true }), "team rows pair readable labels with raw columns").toBeVisible();
    await expect(teamInspect.getByText(/^wins$/), "the raw team column id stays visible").toBeVisible();
    await teamInspect.focus();
    await page.keyboard.press("Escape");
    await expect(teamInspectButton, "Escape returns focus to the team Inspect button").toBeFocused();

    await expandRailItemIfPresent(page, "Illustrative scouting memo");
    const memo = artifactByTitle(page, "Illustrative scouting memo");
    await memo.scrollIntoViewIfNeeded();
    const readable = memo.getByText("Design fixture · Row 1 · Zone, Pct", { exact: true });
    await expect(readable, "the memo citation leads with the humanized source, one-based row and columns").toBeVisible({ timeout: 5_000 });
    await expect(memo.getByText("Cited rows:"), "the raw Cited rows copy is gone").toHaveCount(0);
    const combined = memo.getByText("Design fixture shot profile breakdown · Row 5 · Contest rate, Shot frequency", { exact: true });
    await expect(combined, "repeated source/row pairs combine their columns into one readable line").toBeVisible();
    await expect(readable, "the raw anchor stays inspectable on hover").toHaveAttribute("title", "design-fixture row 0 (zone, pct)");
    const watchouts = memo.locator("section", { hasText: "Watchouts" });
    await expect(watchouts.getByText(/Row \d+/), "the uncited section shows no citation line").toHaveCount(0);
    const collision = memo.getByText("Salary records (silver_salaries) · Row 1 · Raw salary, Salary; Salary records (salary_records) · Row 1 · Cap hit", { exact: true });
    await expect(collision, "colliding labels carry their raw ids, qualifiers survive and the repeated anchor merges").toBeVisible();
  });
}
