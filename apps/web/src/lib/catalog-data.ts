import "server-only";
import { prisma } from "@wom/db";
import { parseSources, sourceAttributions } from "@wom/scenario";
import { ACTIVE_SESSION_STATUSES, FINAL_SESSION_STATUSES } from "./labels";
import { getCapacity } from "./capacity";
import { isObservabilityScenario } from "./observability";
import { groupScenarioVariants } from "./catalog";
import { parseEnvironment } from "../app/(app)/scenario-json";

export async function getPlayerCatalog(userId: string) {
  const [all, solved, tried, activeSession, capacity] = await Promise.all([
    prisma.scenario.findMany({ where: { isPublished: true }, orderBy: { createdAt: "asc" }, select: { id: true, slug: true, title: true, summary: true, type: true, difficulty: true, durationMin: true, tags: true, environmentJson: true, sourcesJson: true } }),
    prisma.trainingSession.groupBy({ by: ["scenarioId"], where: { userId, status: "FINISHED" }, _max: { score: true } }),
    prisma.trainingSession.groupBy({ by: ["scenarioId"], where: { userId, status: { in: [...FINAL_SESSION_STATUSES] } } }),
    prisma.trainingSession.findFirst({ where: { userId, status: { in: [...ACTIVE_SESSION_STATUSES] } }, orderBy: { createdAt: "desc" }, select: { id: true, expiresAt: true, scenario: { select: { title: true } }, material: { select: { title: true } } } }),
    getCapacity(),
  ]);
  const best = new Map(solved.map((r) => [r.scenarioId, r._max.score]));
  const triedIds = new Set(tried.map((r) => r.scenarioId));
  const cards = all.flatMap((s) => {
    const env = parseEnvironment(s.environmentJson);
    if (!env) return [];
    return [{ id: s.id, slug: s.slug, title: s.title, summary: s.summary, type: s.type, difficulty: s.difficulty, durationMin: s.durationMin, tags: s.tags, kind: env.kind,
      origin: parseSources(s.sourcesJson).length ? "postmortem" as const : "authored" as const, basedOn: sourceAttributions(s.sourcesJson), startupSec: env.startup?.expectedSec ?? null,
      progress: best.has(s.id) ? { state: "solved" as const, score: best.get(s.id) ?? null } : triedIds.has(s.id) ? { state: "tried" as const, score: null } : null,
      grafana: isObservabilityScenario(s.slug) }];
  });
  return { items: groupScenarioVariants(cards), capacity, activeSession: activeSession ? { id: activeSession.id, expiresAt: activeSession.expiresAt?.toISOString() ?? null, scenarioTitle: activeSession.material?.title ?? activeSession.scenario.title } : null };
}
