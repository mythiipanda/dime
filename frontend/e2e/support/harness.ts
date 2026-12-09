import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test as base, type Page, type TestInfo } from "playwright/test";

export const backendUrl = process.env.DIME_BROWSER_BACKEND_URL ?? "http://localhost:8000";
export const frontendUrl = process.env.DIME_BROWSER_FRONTEND_URL ?? "http://localhost:3000";

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [async ({ page }, use) => {
    await installExternalMediaStub(page);
    const errors: string[] = [];
    page.on("console", message => {
      if (message.type() === "error") errors.push(`${message.text()} @ ${message.location().url}`);
    });
    page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
    await use(errors);
    expect(errors, "browser console and page errors").toEqual([]);
  }, { auto: true }],
});

export { expect };

export type ThemeName = "light" | "dark";

export async function installTheme(page: Page, theme: ThemeName): Promise<void> {
  await page.addInitScript(value => {
    window.localStorage.setItem("bui-theme", value);
  }, theme);
}

async function installExternalMediaStub(page: Page): Promise<void> {
  await page.route("https://cdn.nba.com/headshots/**", async route => {
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
    });
  });
}

export async function installBackendStub(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === "/api/threads"
      ? { threads: [] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : { ok: true };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    });
  });
}

function evidenceRoot(): string {
  return process.env.DIME_BROWSER_EVIDENCE_DIR ?? path.join(process.cwd(), "e2e", "artifacts", "evidence");
}

function safeName(name: string): string {
  return name.replace(/[^a-z0-9_.-]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
}

export async function evidenceShot(page: Page, testInfo: TestInfo, name: string, fullPage = false): Promise<string> {
  const root = evidenceRoot();
  await mkdir(root, { recursive: true });
  const file = path.join(root, `${testInfo.project.name}-${safeName(testInfo.title)}-${safeName(name)}.png`);
  await page.screenshot({ path: file, fullPage });
  return file;
}

export async function settle(page: Page, ms = 250): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(ms);
}

export function screenshotsEnabled(): boolean {
  return process.env.DIME_BROWSER_SKIP_SCREENSHOTS !== "1";
}

export function artifactByTitle(page: Page, title: string) {
  const inline = page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).first();
  const rail = page.locator(".rail-item").filter({ has: page.locator(".rail-item-title", { hasText: title }) }).first();
  return inline.or(rail).first();
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${url} failed with ${response.status}: ${JSON.stringify(body)}`);
  return body as T;
}
