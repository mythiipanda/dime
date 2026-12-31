import { apiJson, backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

type CapSheet = {
  players: { player: string; years: { season: string; option?: string | null; salary?: number | null; counts_as_standard?: boolean }[] }[];
};

test("live cap sheet loads warehouse data and reprices an option", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const sheet = await apiJson<CapSheet>(`${backendUrl}/api/cap/sheet?team=BOS&season=2026-27`);
  const option = sheet.players.flatMap(player => player.years
    .filter(year => year.option && year.salary != null && year.counts_as_standard !== false)
    .map(year => ({ player: player.player, season: year.season })))[0];
  expect(option, "warehouse cap fixture has a standard contract with a priced option").toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/cap");
  await expect(page.getByRole("group", { name: "BOS payroll compared with cap thresholds for 2026-27" })).toBeVisible({ timeout: 90_000 });
  const optionCell = `option for ${option.player} in ${option.season}: `;
  await page.getByRole("button", { name: optionCell + "mark declined in the scenario" }).click();
  await expect(page.getByRole("button", { name: optionCell + "clear the decline from the scenario" })).toBeVisible();
  await expect(page.getByText(`Evaluation season ${option.season}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share scenario", exact: true })).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "cap-live-option");
});
