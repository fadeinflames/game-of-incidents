import { prisma } from "@wom/db";
import { FakeRuntimeProvider } from "@wom/runtime";
import { assertTestDatabase } from "../../../../services/orchestrator/test/setup/guard";
import { SessionService, ACTIVE_STATUSES } from "../../../../services/orchestrator/src/sessions";
import { createServer } from "../../../../services/orchestrator/src/server";
import { TerminalTokenStore } from "../../../../services/orchestrator/src/terminal-tokens";

const db = process.env.DATABASE_URL ?? "";
assertTestDatabase(db, { NODE_ENV: "test" });
const internalToken = process.env.INTERNAL_TOKEN ?? "";
if (!internalToken || process.env.WOM_SMOKE !== "1" || new URL(db).hostname !== "127.0.0.1") {
  throw new Error("Only the local Playwright smoke profile may start this fixture");
}
const sessions = new SessionService(prisma, new FakeRuntimeProvider(), {
  maxSessionsPerUser: 1, maxSessionsGlobal: 4, maxK8sSessions: 1, maxObservabilitySessions: 2,
  observedSlugs: new Set(process.env.WOM_OBSERVABILITY_SLUGS?.split(",")),
  defaultTtlMin: 30, breakTimeoutMs: 3000, graderTimeoutMs: 3000,
});
async function start() {
  const user = await prisma.user.findUniqueOrThrow({ where: { username: "demo" } });
  const scenario = await prisma.scenario.findUniqueOrThrow({ where: { slug: "nginx-502-upstream" } });
  await prisma.trainingSession.upsert({
    where: { id: "smoke-legacy-history" }, update: {},
    create: {
      id: "smoke-legacy-history", userId: user.id, scenarioId: scenario.id,
      status: "KILLED", finishedAt: new Date(),
    },
  });
  createServer({
    sessions, tokens: new TerminalTokenStore(30_000), internalToken,
    activeSessionCount: () => prisma.trainingSession.count({ where: { status: { in: ACTIVE_STATUSES } } }),
  }).listen(35972, "127.0.0.1");
}
void start();
