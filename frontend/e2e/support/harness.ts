import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test as base, type Page, type TestInfo } from "playwright/test";

export const backendUrl = process.env.DIME_BROWSER_BACKEND_URL ?? "http://localhost:8000";
export const frontendUrl = process.env.DIME_BROWSER_FRONTEND_URL ?? "http://localhost:3000";

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text());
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

export function artifactByTitle(page: Page, title: string) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).first();
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${url} failed with ${response.status}: ${JSON.stringify(body)}`);
  return body as T;
}
