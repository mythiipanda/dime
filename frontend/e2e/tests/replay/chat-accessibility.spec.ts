import { artifactByTitle, expect, installBackendStub, installTheme, test } from "../../support/harness";
import type { Page } from "playwright/test";

function colorLightness(color: string): number {
  const lab = /^lab\(\s*([\d.]+)%?/i.exec(color);
  if (lab) return Number.parseFloat(lab[1]);
  const oklch = /^oklch\(\s*([\d.]+)/i.exec(color);
  if (oklch) return Number.parseFloat(oklch[1]) * 100;
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color);
  if (rgb) return (0.2126 * Number.parseFloat(rgb[1]) + 0.7152 * Number.parseFloat(rgb[2]) + 0.0722 * Number.parseFloat(rgb[3])) / 2.55;
  throw new Error(`unsupported computed color ${color}`);
}

async function openStubbed(page: Page, url = "/ask", threadCount = 0) {
  await installBackendStub(page);
  if (threadCount) await page.route("**/api/threads**", async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ threads: Array.from({ length: threadCount }, (_, index) => ({ id: `thread-${index + 1}`, title: `Conversation ${index + 1}`, updated: "2026-01-01T00:00:00Z", turns: 1 })) }),
    });
  });
  await page.goto(url);
}

test("keyboard focus renders a visible computed focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await openStubbed(page);
  const skip = page.getByRole("link", { name: "Skip to content" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  const ring = await skip.evaluate(element => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      focusVisible: element.matches(":focus-visible"),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor,
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
    };
  });
  expect(ring.focusVisible).toBe(true);
  expect(ring.outlineWidth).toBe("2px");
  expect(ring.outlineStyle).toBe("solid");
  expect(ring.outlineColor).not.toBe("transparent");
  expect(ring.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(ring.left).toBeGreaterThanOrEqual(0);
  expect(ring.top).toBeGreaterThanOrEqual(0);
  expect(ring.right).toBeLessThanOrEqual(1440);
  expect(ring.bottom).toBeLessThanOrEqual(900);
});

test("desktop sidebar preserves populated chat search while grouped destinations fit the primary nav", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await openStubbed(page, "/ask", 20);
  await expect(page.getByRole("textbox", { name: "Search chats" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const more = nav.getByRole("button", { name: "Tools", exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(nav.getByRole("button", { name: "Trades", exact: true })).toBeInViewport();
  await expect(nav.getByRole("button", { name: "Workflows" })).toBeVisible();
  await more.click();
  await expect(nav.getByRole("button", { name: "Workflows" })).toHaveCount(0);
  const layout = await page.evaluate(() => {
    const aside = document.querySelector(".dime-sidebar");
    const nav = document.querySelector(".sidebar-nav-scroll");
    const search = document.querySelector(".sidebar-search")?.getBoundingClientRect();
    const chats = document.querySelector(".sidebar-recents");
    return {
      searchTop: search?.top ?? -1,
      searchBottom: search?.bottom ?? -1,
      viewportHeight: window.innerHeight,
      asideOverflowY: aside ? getComputedStyle(aside).overflowY : "",
      chatHeight: chats?.getBoundingClientRect().height ?? 0,
      reachable: !!nav && !!chats && nav.contains(chats) && getComputedStyle(nav).overflowY === "auto",
      navExtraHeight: nav ? nav.scrollHeight - nav.clientHeight : 0,
    };
  });
  expect(layout.searchTop).toBeGreaterThanOrEqual(0);
  expect(layout.searchBottom).toBeLessThanOrEqual(layout.viewportHeight);
  expect(layout.asideOverflowY).toBe("hidden");
  expect(layout.reachable).toBe(true);
  expect(layout.chatHeight).toBeGreaterThan(300);
  expect(layout.navExtraHeight).toBe(0);
});

test("reduced motion removes sidebar motion at mobile width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installTheme(page, "light");
  await openStubbed(page);
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.locator(".nav-drawer")).toBeVisible({ timeout: 5_000 });
  const motion = await page.locator(".nav-drawer .dime-sidebar").evaluate(element => {
    const style = getComputedStyle(element);
    return {
      media: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      transitionDuration: style.transitionDuration,
      transitionProperty: style.transitionProperty,
      animationDuration: style.animationDuration,
    };
  });
  expect(motion.media).toBe(true);
  expect(motion.transitionProperty).toBe("none");
  expect(motion.transitionDuration).toBe("0s");
  expect(Number.parseFloat(motion.animationDuration)).toBeLessThanOrEqual(0.00001);
});

test("390px chat layout stays narrow without page-level horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTheme(page, "light");
  await openStubbed(page, "/ask?replay=generative");
  await expect(page.getByText("Development replay · illustrative data, not live analysis")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  await expect(page.locator(".dime-sidebar")).toBeHidden();
  const layout = await page.evaluate(() => {
    const main = document.querySelector(".dime-main")?.getBoundingClientRect();
    const prompt = document.querySelector(".prompt-bar")?.getBoundingClientRect();
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      mainWidth: main?.width ?? 0,
      promptLeft: prompt?.left ?? -1,
      promptRight: prompt?.right ?? -1,
    };
  });
  expect(layout.clientWidth).toBe(390);
  expect(layout.scrollWidth).toBeLessThanOrEqual(390);
  expect(layout.mainWidth).toBe(390);
  expect(layout.promptLeft).toBeGreaterThanOrEqual(0);
  expect(layout.promptRight).toBeLessThanOrEqual(390);
});

test("dark theme renders dark computed surfaces with light foreground text", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await openStubbed(page, "/ask?replay=generative");
  await expect(page.getByText("Development replay · illustrative data, not live analysis")).toBeVisible();
  await expect(artifactByTitle(page, "Illustrative player snapshot")).toBeVisible({ timeout: 15_000 });
  const colors = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const surfaceElement = document.querySelector(".prompt-bar") ?? document.body;
    const surface = getComputedStyle(surfaceElement);
    return {
      dark: document.documentElement.classList.contains("dark"),
      background: body.backgroundColor,
      foreground: body.color,
      surface: surface.backgroundColor,
    };
  });
  expect(colors.dark).toBe(true);
  expect(colorLightness(colors.background)).toBeLessThan(25);
  expect(colorLightness(colors.surface)).toBeLessThan(35);
  expect(colorLightness(colors.foreground)).toBeGreaterThan(80);
});

test("next view follows the path even without a tab parameter", async ({ page }) => {
  await installBackendStub(page);
  await page.route("**/api/cap/league**", route => route.fulfill({ json: { ok: false, error: "Unavailable" } }));
  await page.goto("/cap?team=BOS&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect(page).toHaveURL(/\/league\?/);
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect(page).toHaveURL(/\/cap\?/);
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
});
