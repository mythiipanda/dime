import { backendUrl, expect, test } from "../../support/harness";

test("starred work stays visible across notebooks, dashboards and the project without changing its version", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/project");
  await expect(page.getByRole("button", { name: "Add source" })).toBeVisible();
  const headers = { "x-dime-owner": await page.evaluate(() => localStorage.getItem("dime_client")!) };
  const project = new URL(page.url()).searchParams.get("project");
  const target = "Dončić · rotation notes";
  for (const title of [target, "Transition", "Qualifying offers", "Centers", "December", "Switches", "Rebounding"]) {
    const note = { id: "play", kind: "markdown", source: title };
    const dashboard = { display: "auto", title };
    const payload = { cells: [title === target ? { ...note, dashboard } : note] };
    const response = await request.post(`${backendUrl}/api/objects`, {
      headers, data: { kind: "notebook", title, project_id: project, payload },
    });
    expect(response.status()).toBe(201);
  }
  const go = (tab: string) => page.goto(`/${tab}?project=${project}`);
  await go("notebooks");
  const books = page.getByRole("region", { name: "Saved notebooks" });
  const search = books.getByRole("searchbox");
  await search.fill("notes doncic");
  await expect(books.getByRole("listitem")).toHaveCount(1);
  await search.press("Escape");
  await expect(books.getByRole("listitem").last()).toContainText(target);
  const star = books.getByRole("button", { name: "Star " + target, exact: true });
  await star.press("Enter");
  await expect(books.getByRole("button", { name: "Unstar " + target })).toBeInViewport();
  await expect(books.getByRole("listitem").first()).toContainText(target);
  await go("project");
  await page.getByRole("button", { name: "Open dashboard for " + target }).click();
  await expect(page.getByText("1 tile · Version 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to dashboards" }).click();
  await books.getByRole("button", { name: "Unstar " + target }).click();
  await expect(star).toBeVisible();
  await go("project");
  await expect(page.getByRole("button", { name: "View all (7)" })).toBeVisible();
  await expect(page.getByText(target)).toHaveCount(0);
});
