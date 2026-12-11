import { apiJson, backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

type CapSheet = {
  players: { player: string; years: { season: string; option?: string | null; salary?: number | null }[] }[];
};

test("live cap sheet loads warehouse data and reprices an option", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const sheet = await apiJson<CapSheet>(`${backendUrl}/api/cap/sheet?team=BOS&season=2026-27`);
  const optionPlayer = sheet.players.find(player => player.years.some(year => year.option && year.salary != null));
  expect(optionPlayer, "warehouse cap fixture has at least one option cell").toBeTruthy();
  const firstPlayer = sheet.players[0]?.player;
  expect(firstPlayer).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=cap");
  await expect(page.getByText(firstPlayer ?? "")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("group", { name: /cap orientation/ })).toBeVisible();
  const optionButton = page.locator("button[title$='in the scenario']").first();
  await expect(optionButton).toBeVisible();
  await optionButton.click();
  await expect(page.getByText(/evaluation season/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share scenario", exact: true })).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "cap-live-option");
});
