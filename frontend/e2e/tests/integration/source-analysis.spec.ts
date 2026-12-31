import { expect, test } from "../../support/harness";

test("a saved research comparison and a payroll plan share one versioned project dashboard", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/compare?files=1");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const save = page.getByRole("dialog", { name: "Save dashboard" });
  const tile = (name: string) => page.getByRole("article", { name, exact: true });
  const title = "Offseason review";
  await button("Use Finals box score").click();
  const project = new URL(page.url()).searchParams.get("project");
  expect(project).toMatch(/^[a-f0-9]{32}$/);
  for (const name of ["Jayson Tatum", "Luka Dončić"]) {
    await page.getByRole("checkbox", { name: "Compare " + name }).check();
  }
  await button("Rank by Points").click();
  await page.getByRole("option", { name: "Assists", exact: true }).click();
  await expect(page.getByRole("region", { name: "Comparison", exact: true })).toContainText("Assists difference · 6");
  await button("Save dashboard").click();
  await save.getByRole("textbox", { name: "Name" }).fill(title);
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(tile("Difference").getByText("6", { exact: true }).filter({ visible: true })).toBeVisible({ timeout: 25_000 });
  await expect(tile("Comparison")).toContainText("Luka Dončić");
  const dashboard = new URL(page.url()).searchParams.get("nb");
  expect(dashboard).toBeTruthy();

  await page.goto(`/cap?files=1&project=${project}`);
  await button("Use Boston contracts").click();
  await page.getByRole("checkbox", { name: "Include Jordan Walsh" }).check();
  await page.getByLabel("Spending limit (USD)").fill("197000000");
  await expect(page.getByText("$3,689,578 remaining")).toBeVisible();
  await page.reload();
  await expect(page.getByText("$3,689,578 remaining")).toBeVisible();
  await button("Save dashboard").click();
  await save.getByRole("button", { name: /Notebook New notebook/i }).click();
  await page.getByRole("option", { name: title }).click();
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(tile("Projected payroll")).toContainText("$193.31M", { timeout: 30_000 });
  await expect(tile("Room below the spending limit")).toContainText("$3.69M");
  await expect(tile("Assists")).toContainText("2024 Finals");
  await expect(tile("Included contracts")).toContainText("Jordan Walsh");
  await expect(tile("Included contracts")).not.toContainText("Baylor Scheierman");
  expect(new URL(page.url()).searchParams.get("nb")).toEqual(dashboard);
  await page.reload();
  await expect(tile("Difference")).toContainText("Assists");
  await expect(tile("Projected payroll")).toContainText("$193.31M");
  await expect(page.getByText("8 tiles · Version 2", { exact: true })).toBeVisible();
});
