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
    await expect(card.getByText("Points per 100 possessions vs. average"), "the shared floorprint unit shows once above the group").toHaveCount(1);
    await expect(card.getByText("points_per_100_vs_average"), "the raw unit id never renders on the card").toHaveCount(0);
    await expect(card.getByText("62%"), "lineup reliability renders as a percent").toBeVisible();
    await expect(card.getByText("fraction_0_1"), "the raw fraction unit never renders on the card").toHaveCount(0);
    await expect(card.getByText("Possession RAPM"), "the lineup input is humanized").toBeVisible();
    await expect(card.getByText("possession_rapm"), "the raw machine id never renders on the card").toHaveCount(0);
    await expect(card.locator("dd", { hasText: /^0$/ }).first(), "zero values render as zero").toBeVisible();
    await expect(card.locator("dd span[aria-label='Not available']").first(), "missing values render the missing marker").toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await settle(page, 120);
    if (screenshotsEnabled()) await expect(card).toHaveScreenshot(`player-card-${entry.name}.png`);
  });
}
