import { defineConfig } from "playwright/test";

const outputDir = process.env.DIME_BROWSER_TEST_OUTPUT ?? "e2e/artifacts/test-results";
const resultsJson = process.env.DIME_BROWSER_RESULTS_JSON ?? "e2e/artifacts/results.json";
const htmlReport = process.env.DIME_BROWSER_HTML_REPORT ?? "e2e/artifacts/html-report";

const ci = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e/tests",
  outputDir,
  timeout: ci ? 90_000 : 45_000,
  expect: {
    timeout: ci ? 20_000 : 8_000,
    toHaveScreenshot: {
      animations: "disabled",
      maxDiffPixelRatio: 0.02,
      threshold: 0.2,
    },
  },
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: process.env.DIME_BROWSER_WORKERS ? Number(process.env.DIME_BROWSER_WORKERS) : 3,
  reporter: [
    ["line"],
    ["json", { outputFile: resultsJson }],
    ["html", { outputFolder: htmlReport, open: "never" }],
  ],
  use: {
    baseURL: process.env.DIME_BROWSER_FRONTEND_URL ?? "http://localhost:3000",
    actionTimeout: ci ? 20_000 : 10_000,
    navigationTimeout: ci ? 40_000 : 20_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
  ],
});
