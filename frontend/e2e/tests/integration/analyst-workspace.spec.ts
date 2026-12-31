import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, installTheme, test } from "../../support/harness";

test("short screens scroll command results without pushing search off screen", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 350 });
  await page.goto("/project");
  await expect(page.getByRole("button", { name: "Try Boston payroll" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const menu = page.getByRole("dialog");
  const search = menu.getByRole("combobox");
  const results = menu.getByRole("listbox", { name: "Search results" });
  await expect(search).toBeFocused();
  const options = results.getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).not.toBeInViewport();
  await search.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toBeInViewport({ ratio: 0.98 });
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(menu).toBeHidden();
});

test("the recorded answer opens the matching evidence without running a model", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/chat/stream")) calls.push(request.url());
  });
  await page.goto("/project");
  await page.getByRole("button", { name: "View agent answer" }).click();
  for (const [amount, player] of [["$7,818,189", "Total"], ["$2,406,205", "Jordan Walsh"]]) {
    const figure = page.getByRole("button", { name: amount + " — inspect the source row behind this figure" });
    await figure.click();
    const row = page.locator('[data-evidence-row="target"]');
    await expect(row).toContainText(player);
    await expect(row).toContainText(amount.slice(1));
    await page.getByRole("button", { name: "Close evidence panel" }).click();
    await expect(figure).toBeFocused();
  }
  expect(calls).toEqual([]);
});

test("a project payroll dashboard survives refresh, offline export and notebook restore", async ({ page, browser }, testInfo) => {
  test.setTimeout(90_000);
  await installTheme(page, "light");
  const project = "Offseason options";
  const filename = "Summer contracts.csv";
  const title = `Payroll · ${filename}`;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const recent = page.getByRole("region", { name: "Recent work" });
  const notebook = page.getByRole("textbox", { name: "Notebook title" });
  const tile = (name: string) => page.getByRole("article", { name, exact: true });

  await page.goto("/project");
  await button("Switch project, My project").click();
  await button("New project").click();
  await page.getByLabel("New project", { exact: true }).fill(project);
  await button("Create project").click();
  await expect(page.getByRole("heading", { name: project, exact: true })).toBeVisible();

  await button("Add source").click();
  const upload = page.getByRole("dialog", { name: "Add source" });
  await upload.locator('input[type="file"]').setInputFiles({
    name: filename,
    mimeType: "text/csv",
    buffer: Buffer.from('Player name,Salary\r\nCasey West,1200000\r\n"Lane, Sky",2200000\r\n'),
  });
  await upload.getByRole("button", { name: "Save source" }).click();
  await expect(page.getByRole("heading", { name: filename })).toBeVisible();
  await expect(page.getByText("Lane, Sky", { exact: true })).toBeVisible();
  const aliases = button("SQL table names");
  await expect(aliases).toHaveAttribute("aria-expanded", "false");
  await aliases.click();
  await expect(aliases).toHaveAttribute("aria-expanded", "true");
  const pinnedTable = await page.getByRole("region", { name: "SQL table names" }).getByText(/^src_\w+_v1$/).innerText();

  await button("Dashboards").click();
  await button("Build a payroll dashboard").click();
  const form = page.getByRole("dialog", { name: "Payroll notebook" });
  await expect(form.getByLabel("Contracts", { exact: true })).toContainText(filename);
  const budget = form.getByLabel(/Spending limit in dollars/);
  const submit = form.getByRole("button", { name: "Create dashboard" });
  await expect(submit).toBeEnabled();
  await budget.fill("50,00");
  await expect(submit).toBeDisabled();
  await budget.fill("$5,000,000");
  await submit.click();
  await expect(notebook).toHaveValue(title, { timeout: 30_000 });

  async function expectPayroll() {
    await expect(tile("Listed payroll").getByText("$3.40M", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(tile("Listed payroll")).toContainText("USD millions");
    await expect(tile("Room below the threshold").getByText("$1.60M", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(tile("Largest contracts")).toContainText(/Lane, Sky[\s\S]*Casey West/);
    await expect(tile("All contracts")).toContainText(`${filename} · v1`);
    await expect(page.getByRole("article").getByRole("alert")).toHaveCount(0);
  }

  await expectPayroll();
  const refreshedVersion = page.getByText("4 tiles · Version 2", { exact: true });
  const refreshed: number[] = [];
  page.on("response", response => {
    if (response.request().method() === "POST" && new URL(response.url()).pathname === "/api/sql/rerun") refreshed.push(response.status());
  });
  await button("Refresh queries").click();
  await expect(refreshedVersion).toBeVisible({ timeout: 30_000 });
  expect(refreshed).toEqual([200, 200, 200, 200]);
  await page.reload();
  await expect(refreshedVersion).toBeVisible();
  await expect(notebook).toHaveValue(title);
  await expectPayroll();

  const originalSize = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(() => notebook.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 640, height: 360 });

  await button("Export").click();
  const exportDialog = page.getByRole("dialog", { name: "Export dashboard" });
  await expect(exportDialog).toContainText("4 pinned tiles · Version 2");
  const downloadSnapshot = button("Download snapshot");
  await expect(exportDialog).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => exportDialog.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await downloadSnapshot.scrollIntoViewIfNeeded();
  await expect(downloadSnapshot).toBeInViewport({ ratio: 1 });
  const downloading = page.waitForEvent("download");
  await downloadSnapshot.click();
  await page.setViewportSize(originalSize);
  const path = testInfo.outputPath("payroll.html");
  await (await downloading).saveAs(path);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });
  try {
    await offline.goto(pathToFileURL(path).href);
    await expect(offline.getByRole("heading", { name: title })).toBeVisible();
    await expect(offline.getByText(/Dime dashboard · Version 2/)).toBeVisible();
    await expect(offline.getByRole("cell", { name: "3.4", exact: true })).toBeVisible();
    await expect(offline.getByRole("cell", { name: "1.6", exact: true })).toBeVisible();
    for (const section of ["Largest contracts", "All contracts"]) {
      const table = offline.locator("section").filter({ has: offline.getByRole("heading", { name: section }) });
      const contract = table.getByRole("row").filter({ hasText: "Lane, Sky" });
      await expect(contract.getByRole("cell", { name: "2200000", exact: true })).toBeVisible();
    }
    await expect(offline.locator("body")).toContainText(`${filename} · v1`);
    await expect(offline.locator("body")).not.toContainText(pinnedTable);
    await expect(offline.locator("body")).toContainText("Local table names are anonymized.");
    await expect(offline.locator("body")).toContainText("FROM import_1_summer_contracts_csv_v1");
  } finally {
    await offline.close();
  }

  await button("Export").click();
  await exportDialog.getByRole("button", { name: /^File format/ }).click();
  await page.getByRole("option", { name: "Excel workbook (.xlsx)" }).click();
  await exportDialog.getByLabel("File name").fill("Summer payroll.xlsx");
  const workbook = page.waitForEvent("download");
  await button("Download workbook").click();
  const sheet = await workbook;
  expect(sheet.suggestedFilename()).toBe("Summer payroll.xlsx");
  const workbookPath = testInfo.outputPath("Summer payroll.xlsx");
  await sheet.saveAs(workbookPath);

  await button("Notebook").click();
  await expect(button("Dashboard")).toBeEnabled();
  await notebook.fill("Adjusted payroll");
  await page.getByRole("main").getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Version history" });
  await expect(history.getByRole("button", { name: /Adjusted payroll.*Current/ })).toBeVisible();
  await history.getByRole("button", { name: /^Version 1 · Payroll/ }).click();
  await expect(history).toContainText(pinnedTable);
  await history.getByRole("button", { name: "Restore this version" }).click();
  await expect(history).toBeHidden();
  await expect(notebook).toHaveValue(title);
  await page.reload();
  await expect(notebook).toHaveValue(title);
  await button("Dashboard").click();
  await expectPayroll();

  await button("Project").click();
  await expect(recent.getByText(title, { exact: true })).toBeVisible();
  await button(`Switch project, ${project}`).click();
  await button("My project").click();
  await expect(recent.getByRole("button", { name: "Try Boston payroll" })).toBeVisible();
  await expect(recent).not.toContainText(filename);
  await button("Switch project, My project").click();
  await button(project).click();
  await expect(recent.getByText(title, { exact: true })).toBeVisible();
  await expect(recent.getByText(filename, { exact: true })).toBeVisible();

  await button("Add source").click();
  await upload.locator('input[type="file"]').setInputFiles(workbookPath);
  await upload.getByLabel(/Excel sheet or range/).fill("03 Largest contracts");
  await upload.getByRole("button", { name: "Save source" }).click();
  await expect(page.getByRole("heading", { name: "Summer payroll.xlsx" })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "Lane, Sky" });
  await expect(row).toContainText(/2,?200,?000/);
});

test("a newer source previews the affected results and applies them as one restorable notebook version", async ({ page }) => {
  test.setTimeout(120_000);
  const filename = "Payroll revisions.csv";
  const title = `Payroll · ${filename}`;
  const upload = (salary: number) => ({
    name: filename, mimeType: "text/csv",
    buffer: Buffer.from(`Player name,Salary\r\nCasey West,${salary}\r\n"Lane, Sky",2200000\r\n`),
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const payroll = page.getByRole("article", { name: "Listed payroll" });
  const room = page.getByRole("article", { name: "Room below the threshold" });
  const review = page.getByRole("dialog", { name: "Review source updates" });
  await page.goto("/project");
  await button("Add source").click();
  const add = page.getByRole("dialog", { name: "Add source" });
  await add.locator('input[type="file"]').setInputFiles(upload(1200000));
  await add.getByRole("button", { name: "Save source" }).click();
  await expect(page.getByRole("heading", { name: filename })).toBeVisible();
  const sourcePage = page.url();
  const [csv] = await Promise.all([page.waitForEvent("download"), button("Download CSV").click()]);
  expect(csv.suggestedFilename()).toBe("Payroll revisions v1.csv");
  expect(await readFile(await csv.path(), "utf8")).toBe('"Player name","Salary"\r\n"Casey West","1200000"\r\n"Lane, Sky","2200000"');

  await button("Project").click();
  await button("Choose source").click();
  await page.getByLabel("Search sources").fill("revisions");
  await page.getByRole("dialog", { name: "Choose source" }).getByRole("button").filter({ hasText: filename }).click();
  await expect(page.getByText(`${filename}, version 1`, { exact: true })).toBeVisible();
  await button("Remove context from draft").click();
  await expect(page.getByText(`${filename}, version 1`, { exact: true })).toHaveCount(0);
  await button("Dashboards").click();
  await button("Build a payroll dashboard").click();
  const form = page.getByRole("dialog", { name: "Payroll notebook" });
  await expect(form.getByLabel("Contracts", { exact: true })).toContainText(filename);
  await form.getByLabel(/Spending limit in dollars/).fill("5000000");
  await form.getByRole("button", { name: "Create dashboard" }).click();
  await expect(payroll).toContainText("$3.40M", { timeout: 30_000 });
  await page.goto(sourcePage);
  await button("Refresh").click();
  const refresh = page.getByRole("dialog", { name: "Refresh source" });
  await refresh.locator('input[type="file"]').setInputFiles(upload(1700123.45));
  await refresh.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(refresh).toHaveCount(0);
  await expect(page.getByText("1,700,123.45", { exact: true })).toBeVisible();
  await button("Project").click();
  await button(`Open dashboard for ${title}`).click();
  await payroll.getByRole("button", { name: "Review source update for Listed payroll" }).click();
  await expect(review).toContainText("Linked payroll calculations update together.");
  await expect(review.getByRole("button", { name: "Update 4 tiles" })).toBeVisible();
  await expect(review).toContainText("+$500,123.45", { timeout: 60_000 });
  await expect(review).toContainText("-$500,123.45");
  await expect(review).toContainText("v1 → v2");
  await review.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await expect(payroll).toContainText("$3.40M");
  await expect(room).toContainText("$1.60M");
  await button("Review updates (4)").click();
  await review.getByRole("button", { name: "Update 4 tiles" }).click({ timeout: 60_000 });
  await expect(page.getByText("4 tiles · Version 2", { exact: true })).toBeVisible();
  await page.reload();
  await expect(payroll).toContainText("$3.90M");
  await expect(room).toContainText("$1.10M");
  await expect(payroll).toContainText(`${filename} · v2`);
  await page.getByRole("main").getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Version history" });
  await history.getByRole("button", { name: /^Version 1 · Payroll/ }).click();
  await history.getByRole("radio", { name: "Changes" }).click();
  const changes = history.getByRole("region", { name: "Version changes" });
  await expect(changes).toContainText("+$500,123.45");
  await expect(changes).toContainText("-$500,123.45");
  await expect(changes).toContainText(`${filename} · v1 → v2`);
  await history.getByRole("button", { name: "Restore version 1" }).click();
  await expect(history).toBeHidden();
  await expect(payroll).toContainText("$3.40M");
  await expect(button("Review updates (4)")).toBeVisible();

  const question = "Trace these results back to their sources.";
  const draft = page.getByRole("textbox", { name: "Message Dime" });
  const attachment = button("Remove context from draft");
  await button("Ask Dime").click();
  await button(question).click();
  await expect(draft).toHaveValue(question);
  await expect(draft).toBeFocused();
  await button("Open full conversation").click();
  await expect(page.getByRole("complementary", { name: "Project assistant" })).toHaveCount(0);
  await expect(draft).toHaveValue(question);
  await expect(attachment).toBeVisible();
  await page.reload();
  await expect(attachment).toBeVisible();
  await attachment.click();
  await page.reload();
  await expect(draft).toHaveValue(question);
  await expect(attachment).toHaveCount(0);
});
