import { apiJson, backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

type AssetPlayer = { name: string; salary: number };
type AssetsResponse = { players?: AssetPlayer[] };
type CheckResponse = { ok?: boolean; error?: string };

function esc(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function roster(abbr: string): Promise<AssetPlayer[]> {
  const body = await apiJson<AssetsResponse>(`${backendUrl}/api/trade/assets?team=${abbr}&season=2026-27`);
  return body.players ?? [];
}

async function checkPair(teamA: string, a: string, teamB: string, b: string): Promise<boolean> {
  const response = await fetch(`${backendUrl}/api/trade/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ team_a: teamA, team_b: teamB, players_a: [a], players_b: [b], season: "2026-27" }),
  });
  const body = await response.json().catch(() => null) as CheckResponse | null;
  return response.ok && body?.ok !== false;
}

test("live trade builder constructs a warehouse-backed two-team trade", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const [dal, nyk] = await Promise.all([roster("DAL"), roster("NYK")]);
  expect(dal.length, "DAL roster").toBeGreaterThan(0);
  expect(nyk.length, "NYK roster").toBeGreaterThan(0);
  const candidates: [AssetPlayer, AssetPlayer][] = [];
  for (const a of dal) {
    for (const b of nyk) {
      if (a.salary >= 2 && b.salary >= 2) candidates.push([a, b]);
    }
  }
  candidates.sort((x, y) => Math.abs(x[0].salary - x[1].salary) - Math.abs(y[0].salary - y[1].salary));
  let pair: [AssetPlayer, AssetPlayer] | null = null;
  for (const candidate of candidates.slice(0, 30)) {
    if (await checkPair("DAL", candidate[0].name, "NYK", candidate[1].name)) {
      pair = candidate;
      break;
    }
  }
  expect(pair, "a salary-matched pair the trade checker accepts").toBeTruthy();
  const [outgoing, incoming] = pair as [AssetPlayer, AssetPlayer];
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=trades");
  await expect(page.getByRole("heading", { name: "Build a trade with its consequences in view" })).toBeVisible({ timeout: 30_000 });
  async function chooseTeam(index: number, teamName: string) {
    const trigger = page.locator(`button#trade-team-${index}`);
    if ((await trigger.textContent())?.includes(teamName)) return;
    await trigger.click();
    await page.getByRole("option", { name: teamName, exact: true }).click();
  }
  await chooseTeam(0, "Dallas Mavericks");
  await chooseTeam(1, "New York Knicks");
  const outgoingButton = page.getByRole("button", { name: new RegExp(`^${esc(outgoing.name)} \\$`) });
  const incomingButton = page.getByRole("button", { name: new RegExp(`^${esc(incoming.name)} \\$`) });
  await expect(outgoingButton).toBeVisible({ timeout: 30_000 });
  await outgoingButton.click();
  await expect(incomingButton).toBeVisible({ timeout: 30_000 });
  await incomingButton.click();
  await expect(page.getByText(/Legal trade|Not legal|Matching passes/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/salaries as of/)).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "trade-live");
});
