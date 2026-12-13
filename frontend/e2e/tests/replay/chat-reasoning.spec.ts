import { expect, installBackendStub, installTheme, test } from "../../support/harness";

test("reasoning streams, settles when the answer starts, and expands on demand", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=chat&replay=scouting");
  const stream = page.locator(".reasoning-trace-stream");
  await expect(stream).toBeVisible({ timeout: 15_000 });
  await stream.evaluate(element => element.focus());
  await expect(stream).toBeFocused();
  const streamFocus = await stream.evaluate(element => {
    const style = getComputedStyle(element);
    return { focusVisible: element.matches(":focus-visible"), outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle };
  });
  expect(streamFocus).toMatchObject({ focusVisible: true, outlineWidth: "2px", outlineStyle: "solid" });
  const summary = page.getByRole("button", { name: /Reasoning|Thought for/ });
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".reasoning-trace-stream")).toHaveCount(0);
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(async () => {
    if ((await summary.getAttribute("aria-expanded")) !== "true") {
      await summary.click();
    }
    await expect(summary).toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator(".reasoning-trace-body")).toBeVisible();
  await expect(page.locator(".reasoning-trace-body")).toContainText("scoring efficiency holds up");
});

test("reasoning disclosure keeps keyboard focus visible and honors reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=chat&replay=scouting");
  const summary = page.getByRole("button", { name: /Reasoning|Thought for/ });
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await summary.evaluate(element => element.focus());
  const focus = await summary.evaluate(element => {
    const style = getComputedStyle(element);
    return { focused: document.activeElement === element, focusVisible: element.matches(":focus-visible"), outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
  });
  expect(focus).toMatchObject({ focused: true, focusVisible: true, outlineWidth: "2px", outlineStyle: "solid" });
  expect(focus.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  await expect(async () => {
    if ((await summary.getAttribute("aria-expanded")) !== "true") {
      await page.keyboard.press("Enter");
    }
    await expect(summary).toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator(".reasoning-trace-body")).toBeVisible();
  const motion = await page.locator(".reasoning-trace-caret").evaluate(element => {
    const style = getComputedStyle(element);
    return { transitionProperty: style.transitionProperty, transitionDuration: style.transitionDuration, animationDuration: style.animationDuration };
  });
  expect(motion.transitionProperty).toBe("none");
  expect(Number.parseFloat(motion.animationDuration)).toBeLessThanOrEqual(0.00001);
});

test("reasoning disclosure keeps a touch target and viewport containment at narrow width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=chat&replay=scouting");
  const summary = page.getByRole("button", { name: /Reasoning|Thought for/ });
  await expect(summary).toBeVisible({ timeout: 15_000 });
  const box = await summary.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await summary.click();
  const body = page.locator(".reasoning-trace-body");
  await expect(body).toBeVisible();
  const bodyBox = await body.boundingBox();
  expect(bodyBox?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((bodyBox?.x ?? 0) + (bodyBox?.width ?? 999)).toBeLessThanOrEqual(390);
});
