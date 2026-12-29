import { expect, test } from "../../support/harness";

test("the guided chat plays a follow-up without contacting the backend or touching a real draft", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/**", async route => {
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } });
  });
  await page.addInitScript(() => localStorage.setItem("dime.chat-draft:review", "My unsent draft"));
  await page.goto("/ask?replay=sample&thread=review");
  await expect(page.getByText(/fictional players and statistics/)).toBeVisible();
  await expect(page.getByText(/Casey Example leads in playmaking/).first()).toBeVisible();
  await page.getByRole("button", { name: "How does Alex compare with Blake?" }).click();
  await expect(page.getByText(/Alex leads Blake in both categories/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Replay sample chat" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message Dime" })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("dime.chat-draft:review"))).toBe("My unsent draft");
  expect(requests).toEqual([]);
});

test("a phone user can try a sample and return to a new chat without a provider", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/**", route => route.fulfill({
    json: { models: [], available: {}, threads: [] },
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/ask");
  const input = page.getByRole("textbox", { name: "Message Dime" });
  await expect(input).toBeDisabled();
  await page.getByRole("link", { name: "Try a sample chat" }).click();
  await expect(page.locator(".dime-header")).toContainText("Sample conversation");
  await expect(page.getByRole("button", { name: "How does Alex compare with Blake?" })).toBeVisible();
  await expect(page.getByText(/Casey Example leads in playmaking/).first()).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page).toHaveURL(url => !url.searchParams.has("replay"));
  await expect(input).toBeDisabled();
});
