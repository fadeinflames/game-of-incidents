import { NextResponse } from "next/server";
import { prisma } from "@wom/db";
import { getCurrentUser } from "@/lib/auth";
import { HISTORY_PAGE_SIZE, historyPageWhere, historyWhere, encodeHistoryCursor, decodeHistoryCursor, type HistoryTitle, type HistoryOutcome } from "@/lib/history-query";

export const dynamic = "force-dynamic";
const outcomes = new Set<HistoryOutcome>(["all", "solved", "stopped", "expired", "failed", "active"]);
const fail = (status: number, code: string, message: string) => NextResponse.json({ version: 1, error: { code, message } }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return fail(401, "unauthorized", "Нужно войти заново");
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const rawOutcome = url.searchParams.get("outcome") ?? "all";
  const outcome = outcomes.has(rawOutcome as HistoryOutcome) ? rawOutcome as HistoryOutcome : "all";
  const rawCursor = url.searchParams.get("cursor") ?? undefined;
  const cursor = decodeHistoryCursor(rawCursor);
  if (rawCursor && !cursor) return fail(400, "invalid_cursor", "Некорректный курсор истории");
  const titles: HistoryTitle[] = q ? await prisma.$queryRaw<HistoryTitle[]>`
    SELECT t."scenarioId", t."materialId", COALESCE(m.title, s.title) AS title
    FROM (SELECT DISTINCT "scenarioId", "materialId" FROM "TrainingSession" WHERE "userId" = ${user.id}) t
    JOIN "Scenario" s ON s.id = t."scenarioId"
    LEFT JOIN "ScenarioMaterial" m ON m.id = t."materialId"
  ` : [];
  const filter = historyWhere(user.id, q, outcome, titles);
  const [total, solvedRows, solvedWithoutHints, rows] = await Promise.all([
    prisma.trainingSession.count({ where: { userId: user.id } }),
    prisma.trainingSession.groupBy({ by: ["scenarioId"], where: { userId: user.id, status: "FINISHED" } }),
    prisma.trainingSession.count({ where: { userId: user.id, status: "FINISHED", hintsUsed: { isEmpty: true } } }),
    prisma.trainingSession.findMany({
      where: historyPageWhere(filter, cursor, "next"),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: HISTORY_PAGE_SIZE + 1,
      select: { id: true, status: true, createdAt: true, readyAt: true, finishedAt: true, hintsUsed: true, checkAttempts: true, score: true,
        scenario: { select: { title: true, slug: true } }, material: { select: { title: true } } },
    }),
  ]);
  const hasNext = rows.length > HISTORY_PAGE_SIZE;
  const items = rows.slice(0, HISTORY_PAGE_SIZE).map((row) => ({
    id: row.id, status: row.status, createdAt: row.createdAt.toISOString(), readyAt: row.readyAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null,
    hintsUsed: row.hintsUsed, checkAttempts: row.checkAttempts, score: row.score, scenarioTitle: row.material?.title ?? row.scenario.title, slug: row.scenario.slug,
  }));
  const last = items[items.length - 1];
  return NextResponse.json({ version: 1, data: {
    items,
    progress: { total, solved: solvedRows.length, solvedWithoutHints },
    page: { nextCursor: hasNext && last ? encodeHistoryCursor({ createdAt: new Date(last.createdAt), id: last.id }) : null },
  } }, { headers: { "Cache-Control": "private, no-store" } });
}
