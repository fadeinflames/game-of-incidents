import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e", testMatch: "practice.spec.ts", workers: 1, timeout: 120_000,
  outputDir: "../../.cache/goi-mobile/practice", reporter: "list",
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201", trace: "off", video: "off" },
  projects: [
    { name: "chromium", use: { ...devices["Pixel 5"], browserName: "chromium", viewport: { width: 360, height: 780 } } },
    { name: "webkit", use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
});
