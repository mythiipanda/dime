import { artifactByTitle, evidenceShot, expect, installBackendStub, installTheme, settle, screenshotsEnabled, test, type ThemeName } from "../../support/harness";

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
    const wrapCheck = await inspect.evaluate(el => {
      const raw = Array.from(el.querySelectorAll("dt span")).find(node => node.textContent === "floorprint_offense");
      if (!raw) return null;
      const range = raw.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { right: range.right, boxRight: box.right, width: range.width };
    });
    expect(wrapCheck, "the raw floorprint_offense id exists").toBeTruthy();
    if (wrapCheck) expect(wrapCheck.right <= wrapCheck.boxRight + 1, "long raw ids wrap inside the popover").toBeTruthy();
    await inspect.focus();
    for (let i = 0; i < 30; i += 1) await page.keyboard.press("ArrowDown");
    const lastRow = inspect.getByText("lineup_reliability");
    await expect(lastRow, "the last source row is reachable by keyboard scrolling").toBeInViewport({ timeout: 5_000 });
    const touchScroll = await inspect.evaluate(el => {
      el.scrollTop = 0;
      el.scrollTop = el.scrollHeight;
      return el.scrollTop > 0;
    });
    expect(touchScroll, "the popover content scrolls for touch").toBeTruthy();
    await expect(lastRow, "the last row is in view after scrolling").toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(inspectButton, "Escape returns focus to the Inspect button").toBeFocused();
    const scrollAfter = await transcript.evaluate(el => el.scrollTop);
    expect(scrollAfter, "the transcript does not move through inspect and Escape").toBe(scrollBefore);
  });
}
