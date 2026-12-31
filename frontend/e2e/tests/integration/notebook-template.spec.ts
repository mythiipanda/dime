import { readFile } from "node:fs/promises";
import { expect, test } from "../../support/harness";

test("an analyst reuses a dashboard in a new project without transferring results or running on import", async ({ page }) => {
  test.setTimeout(90_000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const table = page.getByRole("article", { name: "Ranked rows", exact: true });
  async function upload(filename: string, lines: string) {
    const dialog = page.getByRole("dialog", { name: "Add source" });
    await dialog.locator('input[type="file"]').setInputFiles({
      name: filename, mimeType: "text/csv", buffer: Buffer.from("Player,Points\n" + lines),
    });
    await dialog.getByRole("button", { name: "Save source" }).click();
    await expect(dialog).toBeHidden();
  }

  await page.goto("/compare?files=1");
  await button("Add spreadsheet").click();
  await upload("Box scores.csv", "Casey West,26\nWillow Jones,15\n");
  await button("Save dashboard").click();
  const save = page.getByRole("dialog", { name: "Save dashboard" });
  await save.getByRole("textbox", { name: "Name" }).fill("Scoring");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(table).toContainText("Willow Jones", { timeout: 20_000 });
  const original = page.url();
  await button("Dashboard actions").click();
  await button("Download template").click();
  const [download] = await Promise.all([page.waitForEvent("download"), button("Download").click()]);
  const buffer = await readFile(await download.path());
  expect(download.suggestedFilename()).toBe("Scoring.dime.json");
  expect(buffer.toString()).not.toMatch(/Willow Jones|Casey West|[a-f0-9]{32}|"result"/);

  await button("Project").click();
  await button("Switch project, My project").click();
  await button("New project").click();
  await page.getByLabel("New project", { exact: true }).fill("Next season");
  await button("Create project").click();
  await expect(page.getByRole("heading", { name: "Next season" })).toBeVisible();
  await button("Notebooks").click();
  const runs: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/(?:sql\/rerun|chat\/stream)$/.test(request.url())) runs.push(request.url());
  });
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), button("Import template").click()]);
  await picker.setFiles({ name: download.suggestedFilename(), mimeType: "application/json", buffer });
  await button("Add source").click();
  await upload("New scores.csv", "Lane Sky,33\nTaylor West,14\n");
  await expect(button("Create dashboard")).toBeDisabled();
  await page.getByRole("button", { name: /Table 1 · Box scores/ }).click();
  await page.getByRole("option", { name: "New scores.csv · v1" }).click();
  await button("Create dashboard").click();

  await expect(button("Run 2 queries")).toBeVisible();
  const current = new URL(page.url()).searchParams;
  for (const key of ["project", "nb"]) {
    expect(current.get(key)).toBeTruthy();
    expect(current.get(key)).not.toBe(new URL(original).searchParams.get(key));
  }
  expect(runs).toEqual([]);
  await button("Run 2 queries").click();
  await expect(table).toContainText("Lane Sky", { timeout: 20_000 });
  await expect(table).toContainText("New scores.csv · v1");
  await expect(table).not.toContainText("Willow Jones");
  expect(runs).toHaveLength(2);
  expect(runs.every(url => url.endsWith("/sql/rerun"))).toBe(true);
  await expect(page.getByText("2 tiles · Version 2")).toBeVisible();
  await page.goto(original);
  await expect(table).toContainText("Willow Jones");
  await expect(table).not.toContainText("Lane Sky");
});
