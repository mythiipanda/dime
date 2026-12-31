import { backendUrl, expect, test } from "../../support/harness";

test("find a project with the keyboard and carry an unmatched name into creation", async ({ page, request }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/project");
  await expect(button("Switch project, My project")).toBeVisible();
  const owner = await page.evaluate(() => localStorage.getItem("dime_client")!);
  for (const name of ["Contracts", "Draft", "Midseason", "Rotation", "Matchup 10", "Matchup 2"]) {
    const created = await request.post(`${backendUrl}/api/workspaces`, {
      headers: { "x-dime-owner": owner }, data: { name, owner },
    });
    expect(created.ok()).toBeTruthy();
  }
  await page.reload();
  await button("Switch project, My project").click();
  const menu = page.getByRole("dialog", { name: "Projects" });
  const find = menu.getByLabel("Find a project");
  await expect(find).toBeFocused();
  await find.fill("matchup");
  await expect(menu.getByRole("option")).toHaveText(["Matchup 2", "Matchup 10"]);
  await find.press("ArrowDown");
  await find.press("Enter");
  await expect(button("Switch project, Matchup 10")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 460 });
  await button("Switch project, Matchup 10").click();
  await expect(button("New project")).toBeInViewport();
  await expect(button("Rename project")).toBeInViewport();
  await find.fill("Summer league");
  await expect(menu.getByText("No matching projects")).toBeVisible();
  await button("New project").click();
  await expect(menu.getByLabel("New project", { exact: true })).toHaveValue("Summer league");
  await button("Create project").click();
  await expect(button("Switch project, Summer league")).toBeVisible();
});
