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

  const nextDay = await page.context().newPage();
  try {
    await nextDay.setViewportSize({ width: 320, height: 680 });
    await nextDay.goto(page.url());
    const action = (name: string) => nextDay.getByRole("button", { name, exact: true });
    await action("Reopen analysis").click();
    await nextDay.getByRole("button", { name: /Assists · Jayson Tatum vs Luka Dončić/ }).click();
    const comparison = nextDay.getByRole("region", { name: "Comparison", exact: true });
    await expect(comparison).toContainText("Assists difference · 6");
    await action("Rank by Assists").click();
    await nextDay.getByRole("option", { name: "Points", exact: true }).click();
    await expect(comparison).toContainText("Points difference");
    await action("Reset").click();
    await expect(comparison).toContainText("Assists difference · 6");
    await action(title).click();
    await action("Reopen analysis").click();
    await nextDay.getByRole("button", { name: /^Projected payroll ·/ }).click();
    await expect(nextDay.getByText("$3,689,578 remaining")).toBeVisible();
    await expect(nextDay.getByLabel("Spending limit (USD)")).toHaveValue("$197,000,000");
    const walsh = nextDay.getByRole("checkbox", { name: "Include Jordan Walsh" });
    await expect(walsh).toBeChecked();
    await walsh.uncheck();
    await expect(nextDay.getByText("$6,095,783 remaining")).toBeVisible();
    await action("Reset").click();
    await expect(walsh).toBeChecked();
    await action(title).click();
    expect(new URL(nextDay.url()).searchParams.has("analysis")).toBe(false);
    await expect(nextDay.getByText("8 tiles · Version 2", { exact: true })).toBeVisible();
  } finally {
    await nextDay.close();
  }
});
test("Ask respects a detached selection and restores a reviewed comparison without sending", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Message Dime" });
  const question = "Compare these players across the other stats.";
  const context = page.getByRole("dialog", { name: "Attached context" });
  const calls: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/v2/chat/stream")) calls.push(request.method());
  });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/compare?files=1");
  await button("Use Finals box score").click();
  await page.getByRole("checkbox", { name: "Compare Jayson Tatum" }).check();
  await page.getByRole("checkbox", { name: "Compare Luka Dončić" }).check();
  await button("Ask Dime").click();
  await button("Remove context from draft").click();
  await button("Close assistant").click();
  await button("Ask Dime").click();
  await expect(button("Remove context from draft")).toHaveCount(0);
  await button("Attach current selection").click();
  await button(question).click();
  await button("Open full conversation").click();
  await expect(editor).toHaveValue(question);
  await page.reload();

  await expect(editor).toHaveValue(question);
  await page.getByTitle("Review the source and selection").click();
  await expect(context).toContainText("Version 1");
  await context.getByText("View query").click();
  const sql = context.getByRole("region", { name: "SQL query" });
  await expect(sql).toContainText(/FROM src_[a-f0-9]{32}_v1/);
  await expect(sql).toContainText("IN ('Jayson Tatum', 'Luka Dončić')");
  await page.keyboard.press("Escape");
  await button("Remove context from draft").click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(question);
  expect(calls).toEqual([]);
});
