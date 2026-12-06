import { evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

test("live free-provider chat answer streams and renders artifacts", async ({ page }, testInfo) => {
  test.skip(process.env.DIME_BROWSER_LIVE !== "1", "set DIME_BROWSER_LIVE=1 to spend free-provider quota");
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/?tab=chat");
  await expect(page.getByLabel("Message Dime")).toBeVisible();
  await page.getByLabel("Message Dime").fill("Which team does Luka Doncic play for? One sentence.");
  await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("button", { name: "Stop response" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy answer" }).last()).toBeVisible({ timeout: 360_000 });
  await expect(page.locator("article[aria-label='Dime response']").last()).not.toContainText("Something went wrong");
  await settle(page);
  await evidenceShot(page, testInfo, "live-chat");
});
