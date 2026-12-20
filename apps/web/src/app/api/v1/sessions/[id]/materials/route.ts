import { NextResponse } from "next/server";
import { prisma } from "@wom/db";
import { extractSections, REFERENCE_SECTIONS } from "@wom/scenario";
import { getCurrentUser } from "@/lib/auth";
import { FINAL_STATUSES, playerSessionFromRow } from "@/lib/session-record";
import { isObservabilityScenario } from "@/lib/observability";
import { projectSessionTimeline } from "@/lib/session-timeline";
import { parseHints } from "../../../../../(app)/scenario-json";

export const dynamic = "force-dynamic";
const error = (status: number, code: string, message: string) => NextResponse.json({ version: 1, error: { code, message } }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return error(401, "unauthorized", "Нужно войти заново");
  const { id } = await ctx.params;
  const row = await prisma.trainingSession.findFirst({
    where: { id, userId: user.id },
    select: {
      id: true, scenarioId: true, status: true, createdAt: true, readyAt: true, expiresAt: true, finishedAt: true,
      startupMs: true, startupPhase: true, checkAttempts: true, hintsUsed: true, score: true, result: true, lastError: true,
      material: { select: { title: true, difficulty: true, summary: true, briefMd: true, debriefMd: true, guideMd: true, hintsJson: true } },
      scenario: { select: { slug: true, title: true, summary: true, difficulty: true, briefMd: true, debriefMd: true, guideMd: true, hintsJson: true } },
    },
  });
  if (!row) return error(404, "not_found", "Попытка не найдена");
  const material = row.material ?? row.scenario;
  const final = FINAL_STATUSES.has(row.status);
  const pinnedHints = final || row.material ? [] : await prisma.$queryRaw<{ hints: unknown }[]>`
    SELECT "scenarioSnapshot" -> 'hints' AS hints FROM "TrainingSession"
    WHERE id = ${id} AND "userId" = ${user.id} AND "scenarioSnapshot" -> 'v' = '1'::jsonb
  `;
  const allHints = parseHints(Array.isArray(pinnedHints[0]?.hints) ? pinnedHints[0].hints : material.hintsJson);
  const session = playerSessionFromRow(row);
  const grafana = isObservabilityScenario(row.scenario.slug);
  const kinds = grafana ? ["status", "hint", "check", "incident"] : ["status", "hint", "check"];
  const events = final ? await prisma.sessionEvent.findMany({ where: { sessionId: id, kind: { in: kinds } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100, select: { kind: true, payload: true, createdAt: true } }) : [];
  const totalEvents = events.length === 100 ? await prisma.sessionEvent.count({ where: { sessionId: id, kind: { in: kinds } } }) : events.length;
  return NextResponse.json({ version: 1, data: {
    session,
    materials: {
      title: material.title,
      difficulty: material.difficulty,
      summary: material.summary,
      brief: extractSections(material.briefMd ?? material.summary, REFERENCE_SECTIONS),
      guide: material.guideMd,
      criteria: final && session.result?.status === "ok" ? session.result.criteria : null,
    },
    hints: allHints.map(({ level, penalty, text }) => ({ level, penalty, text: row.hintsUsed.includes(level) ? text ?? null : null, opened: row.hintsUsed.includes(level) })),
    debrief: final ? material.debriefMd : null,
    result: final ? session.result : null,
    timeline: final ? projectSessionTimeline(events.reverse(), session.readyAt, session.finishedAt, totalEvents) : [],
    grafanaPath: grafana && !final ? `/grafana/${encodeURIComponent(id)}/` : null,
    legacy: row.material === null,
    serverNow: new Date().toISOString(),
  } }, { headers: { "Cache-Control": "private, no-store" } });
}
