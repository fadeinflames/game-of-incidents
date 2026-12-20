import { defineConfig, devices } from "@playwright/test";

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201";
const live = process.env.GOI_LIVE_LAB === "1";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "mobile-lab.spec.ts",
  timeout: 240_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: "list",
  outputDir: "../../.cache/goi-mobile/lab-test-artifacts",
  use: {
    baseURL: base,
    screenshot: "off",
    trace: "off",
    video: "off",
    ...(live ? {} : { launchOptions: { headless: true } }),
  },
  projects: [
    { name: "chromium-mobile", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "webkit-mobile", use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
});
