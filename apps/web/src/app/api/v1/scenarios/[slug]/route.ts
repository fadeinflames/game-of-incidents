import { NextResponse } from "next/server";
import { prisma } from "@wom/db";
import { extractSections, REFERENCE_SECTIONS } from "@wom/scenario";
import { getCurrentUser } from "@/lib/auth";
import { isObservabilityScenario } from "@/lib/observability";
import { parseEnvironment, parseHints } from "../../../../(app)/scenario-json";

export const dynamic = "force-dynamic";
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ version: 1, error: { code: "unauthorized", message: "Нужно войти заново" } }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const { slug } = await ctx.params;
  const row = await prisma.scenario.findFirst({ where: { slug, isPublished: true }, select: { id: true, slug: true, title: true, summary: true, type: true, difficulty: true, durationMin: true, tags: true, briefMd: true, guideMd: true, hintsJson: true, environmentJson: true } });
  const env = row && parseEnvironment(row.environmentJson);
  if (!row || !env) return NextResponse.json({ version: 1, error: { code: "not_found", message: "Сценарий не найден" } }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const hints = parseHints(row.hintsJson);
  return NextResponse.json({ version: 1, data: { scenario: {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary, type: row.type, difficulty: row.difficulty, durationMin: row.durationMin, tags: row.tags,
    brief: extractSections(row.briefMd ?? row.summary, REFERENCE_SECTIONS), guide: row.guideMd,
    hints: hints.map(({ level, penalty }) => ({ level, penalty })), kind: env.kind, startup: env.startup ?? null,
    grafana: isObservabilityScenario(row.slug),
  } } }, { headers: { "Cache-Control": "private, no-store" } });
}
