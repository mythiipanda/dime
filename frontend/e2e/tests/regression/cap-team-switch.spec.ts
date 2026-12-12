import { apiJson, backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

type CapSheet = {
  players: { player: string }[];
};

for (const width of [1440, 320]) {
  test(`failed team switch leaves the stale cap sheet read-only at ${width}px`, async ({ page, pageErrors }, testInfo) => {
    test.setTimeout(150_000);
    const sheet = await apiJson<CapSheet>(`${backendUrl}/api/cap/sheet?team=BOS&season=2026-27`);
    const firstPlayer = sheet.players[0]?.player;
    expect(firstPlayer).toBeTruthy();
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await page.goto("/?tab=cap");
    await expect(page.getByText(firstPlayer ?? "")).toBeVisible({ timeout: 90_000 });
    await expect(page.locator("[inert]")).toHaveCount(0);
    const consoleBaseline = pageErrors.length;
    await page.route(/\/api\/cap\/sheet\?team=ATL/, route => route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "cap sheet unavailable" }),
    }));
    await page.locator("#cap-team").click();
    await page.getByRole("option", { name: /Atlanta Hawks/ }).click();
    await expect(page.getByText(/last completed cap sheet is shown read-only/)).toBeVisible();
    await expect(page.locator("[inert]")).toHaveCount(1);
    await expect(page.getByText(/Evaluation season/)).toHaveCount(0);
    const expectedFailureLogs = pageErrors.splice(consoleBaseline);
    expect(expectedFailureLogs.some(line => line.includes("503"))).toBe(true);
    await settle(page);
    await evidenceShot(page, testInfo, "failed-team-switch-readonly");
  });
}
