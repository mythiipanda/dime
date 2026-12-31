import { apiJson, backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

type ScoutDossier = {
  sections?: {
    top_lineups?: {
      rows?: { group?: string }[];
    };
  };
};

test("scout dossier exposes warehouse-backed top lineups", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const dossier = await apiJson<ScoutDossier>(`${backendUrl}/api/scout-dossier?team=BOS&opponent=NYK`);
  const rows = dossier.sections?.top_lineups?.rows ?? [];
  expect(rows.length, "top lineup rows in warehouse dossier").toBeGreaterThan(0);
  const expected = rows.map(row => row.group).find(Boolean);
  expect(expected).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await page.goto("/scout");
  await expect(page.locator("#scout-team")).toHaveValue("BOS");
  await expect(page.locator("#scout-opponent")).toHaveValue("NYK");
  await expect(page.getByText("Top lineups")).toBeVisible({ timeout: 90_000 });
  const lineup = expected?.split(/\s+-\s+/).join(" – ");
  await expect(page.getByRole("rowheader", { name: lineup, exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await evidenceShot(page, testInfo, "scout-lineups");
});
