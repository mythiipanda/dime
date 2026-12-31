import { expect, installBackendStub, test } from "../../support/harness";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await installBackendStub(page);
  await page.route("**/api/trade/assets?*", async route => {
    const team = new URL(route.request().url()).searchParams.get("team");
    const players = [{ name: `${team} Fixture`, salary: 20 }];
    const picks = team === "BOS" ? [{ year: 2027, round: 1, orig: "BOS", protection: "Top 3", summary: "Fixture first" }] : [];
    await route.fulfill({ json: { ok: true, team, season: "2026-27", players, picks } });
  });
});

test("scrolling the player ledger keeps both teams aligned with their rosters", async ({ page }) => {
  await page.goto("/trades?team=BOS");
  const headers = page.locator("[data-team-header]");
  const rosters = page.locator("[data-roster-header]");
  await expect(headers).toHaveText([/Boston Celtics/, /Dallas Mavericks/]);
  await expect(rosters).toHaveCount(2);
  await page.getByText("BOS Fixture", { exact: true }).hover();
  await page.mouse.wheel(600, 0);
  await expect(rosters.last()).toBeInViewport({ ratio: 0.95 });
  await expect(headers.last()).toBeInViewport({ ratio: 0.95 });
  const positions = (elements: Element[]) => elements.map(el => el.getBoundingClientRect().left);
  expect(await rosters.evaluateAll(positions)).toEqual(await headers.evaluateAll(positions));
});

test("expanded salary rules leave the full verdict and player controls reachable on short screens", async ({ page }) => {
  const side = { out: 20_000_000, payroll: 180_000_000, allowed_in: 20_000_000, outgoing_needed: 20_000_000 };
  await page.route("**/api/trade/check", route => route.fulfill({ json: { ok: true, rows: {
    team_a: { ...side, team: "BOS" }, team_b: { ...side, team: "DAL" },
    legal: null, issues: [], possible_issues: ["An unknown salary could change the apron calculation."],
    salary_date: "2026-12-14", disclaimer: "Check salary guarantees against the original contracts.",
  } } }));
  await page.goto("/trades?team=BOS");
  for (const team of ["BOS", "DAL"]) await page.getByTitle(`Add ${team} Fixture to the package`).tap();
  const verdict = page.getByRole("region", { name: "Trade salary evaluation" });
  const method = verdict.locator("summary");
  await method.tap();
  await expect(verdict.getByText(/Check salary guarantees/)).toBeVisible();
  expect(await verdict.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.setViewportSize({ width: 1100, height: 600 });
  const player = page.locator('[data-roster-row][data-player-name="BOS Fixture"]');
  await player.tap();
  await expect(player).toHaveAttribute("aria-pressed", "false");
});

test("salary matches distinguish additions from replacements and recheck the exact package", async ({ page, pageErrors }) => {
  const packages: string[][] = [];
  const side = { out: 20_000_000, payroll: 180_000_000, allowed_in: 20_000_000, outgoing_needed: 20_000_000 };
  await page.route("**/api/trade/check", route => {
    const players = route.request().postDataJSON().players_b;
    packages.push(players);
    const fits = players.length > 1;
    return route.fulfill({ json: { ok: true, rows: {
      team_a: { ...side, team: "BOS" },
      team_b: { ...side, team: "DAL", outgoing_needed: fits ? side.out : side.out + 1 },
      legal: fits, issues: fits ? [] : ["DAL takes back too much"],
    } } });
  });
  let attempts = 0;
  await page.route("**/api/trade/partners", route => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: { ok: false, error: "Salary search unavailable" } });
    return route.fulfill({ json: { ok: true, rows: [
      { team: "DAL", legal: true, players: "Wing", package_salary: 20_000_001 },
      { team: "DAL", legal: true, players: "Wing, Guard", package_salary: 22_000_000 },
    ] } });
  });
  await page.goto("/trades?team=BOS");
  for (const team of ["BOS", "DAL"]) await page.getByTitle(`Add ${team} Fixture to the package`).tap();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const verdict = page.getByRole("region", { name: "Trade salary evaluation" });
  await expect(page.getByText("$1", { exact: true })).toBeVisible();
  await button("Find salary matches").tap();
  await expect(page.getByRole("alert").filter({ hasText: "Salary search unavailable" })).toBeVisible();
  await expect.poll(() => pageErrors.length).toBe(1);
  expect(pageErrors.shift()).toMatch(/503 .*\/trade\/partners/);
  await button("Retry").tap();
  await expect(button("Replace DAL Fixture with Wing")).toBeVisible();
  await button("Cancel").tap();
  await expect(button("Find salary matches")).toBeFocused();
  await button("Find salary matches").tap();
  await button("Replace DAL Fixture with Wing").tap();
  await expect(verdict).toBeFocused();
  await button("Find salary matches").tap();
  await button("Add Guard").tap();
  await expect(verdict).toContainText("Legal trade");
  await expect(verdict).toBeFocused();
  expect(packages).toEqual([["DAL Fixture"], ["Wing"], ["Wing", "Guard"]]);
});

test("two checked trades retain separate terms, verdicts and assumptions on a phone", async ({ page }) => {
  const project = { id: "a".repeat(32), name: "Fixture project", member_thread_ids: [], member_object_ids: [] };
  const other = { ...project, id: "b".repeat(32), name: "Another project" };
  await page.route("**/api/workspaces", route => route.fulfill({ json: { workspaces: [project, other] } }));
  const side = { out: 20_000_000, payroll: null, payroll_known: 180_000_000, payroll_after_known: 180_000_000, allowed_in: 25_000_000, outgoing_needed: 0 };
  await page.route("**/api/trade/check", route => route.fulfill({ json: { ok: true, rows: {
    team_a: { ...side, team: "BOS" }, team_b: { ...side, team: "DAL" },
    legal: null, issues: [], possible_issues: ["Incomplete payroll"], salary_date: "2026-12-14",
  } } }));
  let salaryDate = "2026-12-14";
  await page.route("**/api/trade/legs", route => route.fulfill({ json: {
    ok: true, legal: false, issues: ["Stepien violation"], checks: [{ rule: "Pick ownership", checked: true }],
    rows: ["BOS", "DAL"].map(team => ({ team, payroll_before_known: 180_000_000, payroll_after_known: 180_000_000 })),
    meta: { salary_date: salaryDate },
  } }));
  await page.goto(`/trades?team=BOS&project=${project.id}`);
  await expect(page.getByRole("button", { name: "Switch project, Fixture project" })).toBeVisible();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const team of ["BOS", "DAL"]) await page.getByTitle(`Add ${team} Fixture to the package`).tap();
  await button("Trade builder actions").tap();
  await expect(button("Pin trade table")).toBeVisible();
  await expect(button("Pin editable scenario")).toBeVisible();
  await page.keyboard.press("Escape");
  await button("Keep as trade A").tap();
  await expect(button("Compare trades")).toBeDisabled();
  await page.getByRole("button", { name: /^Show BOS draft capital/ }).tap();
  const first = button("Fixture first");
  await first.tap();
  await button("Compare trades").tap();
  const dialog = page.getByRole("dialog", { name: "BOS trade comparison" });
  await expect(dialog).toContainText("At least $180,000,000");
  await expect(dialog).toContainText("Unknown");
  await expect(dialog).toContainText("Illegal");
  await expect(dialog).toContainText("Pick ownership");
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.getByLabel("Trade A assumption").fill("Keep the first");
  await dialog.getByLabel("Trade B assumption").fill("Include the first");
  await dialog.getByRole("button", { name: "Edit A" }).tap();
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await button("Compare trades").tap();
  await dialog.getByRole("button", { name: "Edit B" }).tap();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await button("Compare trades").tap();
  await dialog.getByRole("button", { name: "Save to notebook" }).tap();
  const preview = page.getByRole("region", { name: "Evidence preview" });
  for (const text of ["Keep the first", "Include the first", "Incomplete payroll", "Stepien violation", "2027 R1 (via BOS), top 3", "2026-12-14"]) {
    await expect(preview).toContainText(text);
  }
  await page.goto(`/compare?project=${project.id}`);
  await expect(page.locator("#compare-composer-title")).toBeVisible();
  await page.goto(`/trades?project=${project.id}`);
  await button("Compare trades").tap();
  await expect(dialog.getByLabel("Trade B assumption")).toHaveValue("Include the first");
  await page.goto(`/trades?project=${other.id}`);
  await expect(page.getByRole("button", { name: "Switch project, Another project" })).toBeVisible();
  await expect(page.locator("[data-roster-row]")).toHaveCount(2);
  await expect(button("Compare trades")).toHaveCount(0);
  await expect(page.locator('[data-roster-row][aria-pressed="true"]')).toHaveCount(0);
  await page.goto(`/trades?project=${project.id}`);
  await button("Compare trades").tap();
  await expect(dialog.getByLabel("Trade A assumption")).toHaveValue("Keep the first");
  await expect(dialog.getByLabel("Trade B assumption")).toHaveValue("Include the first");
  await expect(dialog).toContainText("Last checked");
  await dialog.getByRole("button", { name: "Edit B" }).tap();
  await first.tap();
  await expect(button("Compare trades")).toBeDisabled();
  await page.getByRole("button", { name: /^Show BOS draft capital/ }).tap();
  await first.tap();
  await button("Compare trades").tap();
  await expect(dialog.getByLabel("Trade A assumption")).toHaveValue("Keep the first");
  await expect(dialog.getByLabel("Trade B assumption")).toHaveValue("");
  salaryDate = "2026-12-15";
  await page.reload();
  await expect(page.getByText(/starting payroll changed/i)).toBeVisible();
  await expect(button("Compare trades")).toBeDisabled();
  await button("Reset comparison").tap();
  await page.reload();
  await expect(page.locator("[data-roster-row]")).toHaveCount(2);
  await expect(button("Compare trades")).toHaveCount(0);
});
