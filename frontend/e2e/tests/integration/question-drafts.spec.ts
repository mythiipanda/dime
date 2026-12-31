import { expect, test } from "../../support/harness";

test("an unsent question reopens in the right project with its selected source and does not run", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const ask = page.locator("textarea").first();
  const filename = "Bench roles.csv";
  const version = page.getByText(`${filename}, version 1`, { exact: true });
  const question = "How would fewer minutes for Adams change the bench rotation?";
  const recent = page.getByRole("region", { name: "Recent work" });
  const calls: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/chat/stream")) calls.push(request.url());
  });

  await page.goto("/project");
  await button("Switch project, My project").click();
  const firstProject = new URL(page.url()).searchParams.get("project");
  await button("New project").click();
  await page.getByLabel("New project", { exact: true }).fill("Bench notes");
  await button("Create project").click();
  await expect(button("Switch project, Bench notes")).toBeVisible();
  await button("Add source").click();
  const add = page.getByRole("dialog", { name: "Add source" });
  await add.locator('input[type="file"]').setInputFiles({
    name: filename, mimeType: "text/csv", buffer: Buffer.from("player,minutes\nWest,23\nAdams,16\n"),
  });
  await add.getByRole("button", { name: "Save source" }).click();
  await expect(page.getByRole("heading", { name: filename })).toBeVisible();
  await button("Project").click();
  await button("Choose source").click();
  await page.getByRole("dialog", { name: "Choose source" }).getByRole("button").filter({ hasText: filename }).click();
  await expect(version).toBeVisible();
  await ask.fill(question);
  await expect(recent).not.toContainText(question);
  const thread = new URL(page.url()).searchParams.get("thread");

  await page.goto("/project");
  await recent.getByRole("button").filter({ hasText: question }).click();
  await expect(ask).toHaveValue(question);
  await expect(version).toBeVisible();
  expect(new URL(page.url()).searchParams.get("thread")).toBe(thread);
  await page.reload();
  await expect(ask).toHaveValue(question);
  await expect(version).toBeVisible();

  const original = page.url();
  await page.goto(`/ask?project=${firstProject}&thread=${thread}`);
  await expect(button("Switch project, My project")).toBeVisible();
  await expect(ask).toHaveValue("");
  await expect(version).toHaveCount(0);
  await page.goto(original);
  await expect(ask).toHaveValue(question);
  await ask.fill("");
  await button("Project").click();
  await expect(recent).toContainText(filename);
  await expect(recent).not.toContainText(question);
  expect(calls).toEqual([]);
});
