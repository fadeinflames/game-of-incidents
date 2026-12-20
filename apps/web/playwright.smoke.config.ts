import { randomUUID } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { assertTestDatabase } from "../../services/orchestrator/test/setup/guard";

const database = process.env.DATABASE_URL ?? "";
assertTestDatabase(database, { NODE_ENV: "test" });
if (new URL(database).hostname !== "127.0.0.1") throw new Error("Smoke tests require a local test database");
const baseURL = "http://127.0.0.1:35971";
const orchestrator = "http://127.0.0.1:35972";
process.env.E2E_BASE_URL = baseURL;
process.env.E2E_ORCHESTRATOR_URL = orchestrator;
const env = {
  INTERNAL_TOKEN: randomUUID(), DATABASE_URL: database, COOKIE_SECURE: "false",
  ORCHESTRATOR_URL: orchestrator, ORCHESTRATOR_PUBLIC_URL: orchestrator,
  REGISTRATION_ENABLED: "true", NEXT_TELEMETRY_DISABLED: "1",
  WOM_OBSERVABILITY_SLUGS: "blind-monitoring,redial-storm,silent-pager,zone-isolation",
  WOM_DOMAIN: "smoke.example.test", WOM_SMOKE: "1",
};
process.env.WOM_SMOKE = "1";

export default defineConfig({
  testDir: "./e2e",
  grep: /carousels|signed-out training link|an unknown page|icon and the link|public pages fit|public release demo|anyone can register|catalogue has a heading|search combines a title|catalogue splits|wheel picks|app pages fit|a second stand is refused|giving up opens the debrief|local smoke/,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: "list",
  outputDir: "../../.cache/wom-smoke/test-results",
  use: { baseURL, channel: process.env.WOM_SMOKE_BROWSER || undefined, screenshot: "only-on-failure" },
  webServer: [
    { command: "node --import tsx e2e/support/smoke-server.ts", url: orchestrator + "/health", env },
    { command: "node e2e/support/smoke-web.cjs", url: baseURL + "/login", env: { ...env, PORT: "35971", HOSTNAME: "127.0.0.1" } },
  ],
});
