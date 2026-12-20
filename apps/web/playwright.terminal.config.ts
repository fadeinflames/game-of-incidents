import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "terminal-workspace.spec.ts",
  timeout: 90_000,
  expect: { timeout: 12_000 },
  workers: 1,
  reporter: "list",
  outputDir: "../../.cache/goi-mobile/screens/test-artifacts",
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201", screenshot: "off", trace: "off", video: "off" },
  projects: [
    { name: "chromium-mobile", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "webkit-mobile", use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
});
