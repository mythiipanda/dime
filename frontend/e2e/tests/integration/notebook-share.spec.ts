import { evidenceShot, expect, test } from "../../support/harness";

test("copying a notebook link keeps private edits out of the recipient’s copy", async ({ page, browser }, testInfo) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const title = page.getByRole("textbox", { name: "Notebook title" });
  const dialog = page.getByRole("dialog", { name: "Share notebook" });
  const linkField = dialog.getByRole("textbox", { name: "Notebook link" });
  const open = async () => {
    await button("Dashboard actions").click();
    await button("Share full notebook").click();
    await expect(dialog).toContainText("only works on this computer");
  };
  await page.goto("/project");
  await button("Try Boston payroll").click();
  await button("Create dashboard").click();
  await expect(title).toBeVisible({ timeout: 20_000 });
  const original = await title.inputValue();
  const url = page.url();
  await open();
  await expect(linkField).toHaveCount(0);
  await button("Create link").click();
  await expect(linkField).toBeVisible();
  const link = await linkField.inputValue();
  await button("Done").click();
  await expect(button("Dashboard actions")).toBeFocused();

  const reader = await browser.newPage({ viewport: { width: 1280, height: 824 } });
  const errors: string[] = [];
  reader.on("pageerror", error => errors.push(error.message));
  try {
    await reader.goto(link);
    const heading = reader.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(original);
    await expect(reader.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(reader.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    const payroll = reader.getByRole("article", { name: "Payroll before team options" });
    await expect(payroll).toContainText("$190.90M");
    await expect(payroll).toContainText(/Boston contracts.*v1/);
    await expect(reader.getByRole("button", { name: /refresh|edit in notebook/i })).toHaveCount(0);
    await evidenceShot(reader, testInfo, "reader", false);
    await payroll.getByText("Query", { exact: true }).click();
    await expect(payroll.getByText(/SELECT SUM/)).toBeVisible();
    await expect(payroll).not.toContainText(/src_[a-f0-9]{32}/);
    await reader.setViewportSize({ width: 320, height: 640 });
    await expect.poll(() => reader.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await evidenceShot(reader, testInfo, "phone", false);
    const edited = "Payroll with private options";
    await title.fill(edited);
    await open();
    await expect(dialog).toContainText("Version 2 is private");
    await expect(linkField).toHaveValue(link);
    await evidenceShot(page, testInfo, "review", false);
    await button("Copy link").click();
    await expect(dialog.getByRole("status")).toHaveText(/Link copied|Copy the selected link manually/);
    await button("Done").click();
    await button("Dashboard actions").click();
    await button("Duplicate").click();
    const originalId = new URL(url).searchParams.get("nb");
    expect(originalId).toBeTruthy();
    await expect.poll(() => {
      const copyId = new URL(page.url()).searchParams.get("nb");
      return !!copyId && copyId !== originalId;
    }).toBe(true);
    await expect(title).toHaveValue(edited);
    await reader.reload();
    await expect(heading).toHaveText(original);
    await reader.getByRole("button", { name: "Make a copy" }).click();
    const copyTitle = reader.getByRole("textbox", { name: "Notebook title" });
    await expect(copyTitle).toHaveValue(original);
    const readerCopy = reader.url();
    await reader.goto(link);

    await page.goto(url);
    await open();
    await button("Update link").click();
    await button("Share version 2").click();
    await expect(dialog).toContainText("Version 2 is shared");
    await expect(linkField).toHaveValue(link);
    await reader.reload();
    await expect(heading).toHaveText(edited);
    await button("Stop sharing").click();
    await button("Cancel").click();
    await expect(linkField).toHaveValue(link);
    await button("Stop sharing").click();
    await button("Stop sharing").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await reader.reload();
    await expect(heading).toHaveText("Share link not found");
    await expect(reader.getByRole("link", { name: "Go to workspace" })).toHaveAttribute("href", "/");
    await expect(title).toHaveValue(edited);
    await reader.goto(readerCopy);
    await expect(copyTitle).toHaveValue(original);
    expect(errors).toEqual([]);
  } finally {
    await reader.close();
  }
});
