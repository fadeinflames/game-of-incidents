import { NextResponse } from "next/server";
import { Prisma, prisma, type WarmupAttempt } from "@wom/db";
import { getCurrentUser } from "@/lib/auth";
import { isSameOrigin, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { gradeWarmup, questionFor, tasks } from "@/lib/warmups";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ok = (data: object) => NextResponse.json({ version: 1, data }, { headers });
const error = (status: number, code: string, message: string) =>
  NextResponse.json({ version: 1, error: { code, message } }, { status, headers });
const stale = () => error(409, "stale_question", "Задание изменилось. Открой актуальный пример.");
const invalid = () => error(400, "invalid_answer", "Проверь выбранные варианты ответа.");
const unavailable = () => error(404, "not_found", "Разминка недоступна.");
const signIn = () => error(401, "unauthorized", "Нужно войти заново");
const latest = (userId: string, taskId: string) => prisma.warmupAttempt.findFirst({
  where: { userId, taskId }, orderBy: { step: "desc" },
  select: { step: true, review: true, revision: true, variant: true },
});

export async function GET(req: Request) {
  if (process.env.WOM_WARMUPS === "0") return unavailable();
  const user = await getCurrentUser();
  if (!user) return signIn();
  const userId = user.id;
  const query = new URL(req.url).searchParams;
  if (!query.has("id")) {
    if (query.has("variant")) return unavailable();
    const items = await Promise.all(tasks.map(async task => {
      const row = await latest(userId, task.id);
      const step = row?.step ?? 0;
      const correct = await prisma.warmupAttempt.count({
        where: { userId, taskId: task.id, step: { lte: step }, correct: true, independent: true },
      });
      const review = row?.review ?? null;
      const variant = review ?? (row?.variant === "a" ? "b" : "a");
      return { ...task, step, variant, review, correct, answered: step };
    }));
    return ok({ items });
  }

  const question = questionFor(query.get("id")!, query.get("variant") ?? "");
  if (!question) return unavailable();
  const [last, scenario] = await Promise.all([
    latest(userId, question.id),
    prisma.scenario.findFirst({
      where: { isPublished: true, tags: { has: question.topic } },
      select: { slug: true, title: true }, orderBy: { slug: "asc" },
    }),
  ]);
  return ok({ question: { ...question, step: (last?.step ?? 0) + 1, ...(scenario ? { scenario } : {}) } });
}

export async function POST(req: Request) {
  if (process.env.WOM_WARMUPS === "0") return unavailable();
  if (!isSameOrigin(req)) return error(403, "cross_origin", "Запрос с другого сайта отклонён");
  const user = await getCurrentUser();
  if (!user) return signIn();
  const userId = user.id;
  const rate = rateLimit(`warmups:${userId}`, { limit: 60, windowMs: 60_000 });
  if (!rate.ok) {
    const response = error(429, "rate_limit", "Слишком много ответов. Попробуй позже.");
    response.headers.set("Retry-After", String(Math.ceil(rate.retryAfterMs / 1000)));
    return response;
  }
  const body = await readJson(req, { maxBytes: 4096 });
  if (!body.ok) return body.response.status === 413 ? error(413, "too_large", "Слишком большой запрос") : invalid();
  const { id, variant, step, submissionId, revision, selected: input } = body.data;
  if (typeof id !== "string" || typeof variant !== "string" || typeof submissionId !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(submissionId) ||
      typeof step !== "number" || !Number.isSafeInteger(step) || step < 1 ||
      !Array.isArray(input) || input.length === 0 || input.length > 16 ||
      !input.every(value => typeof value === "string")) return invalid();
  const question = questionFor(id, variant);
  if (!question || question.revision !== revision) return stale();
  const selected = [...new Set<string>(input)].sort();
  if (question.type !== "multiple" && question.groups.some(group =>
    group.options.filter(option => selected.includes(option.id)).length !== 1)) return invalid();
  const grade = gradeWarmup(id, variant, revision, selected);
  if (!grade) return invalid();

  const respond = async (row: WarmupAttempt) => {
    const needsNewVariant = !!row.review && !!await prisma.warmupAttempt.findFirst({
      where: { userId, taskId: id, revision, variant: row.review, step: { lte: row.step } }, select: { step: true },
    });
    return ok({ feedback: { ...grade, selected, queued: !!row.review, independent: row.independent, needsNewVariant } });
  };
  // Uniqueness enforces both one submission per step and one body per submission.
  // Concurrent retries re-read the winning immutable row, even after another step.
  const replay = async () => {
    const saved = await prisma.warmupAttempt.findUnique({ where: { userId_submissionId: { userId, submissionId } } });
    return saved && saved.taskId === id && saved.variant === variant && saved.revision === revision &&
      saved.step === step && JSON.stringify(saved.selected) === JSON.stringify(selected) ? respond(saved) : stale();
  };
  const last = await latest(userId, id);
  if (step !== (last?.step ?? 0) + 1) return replay();
  const seen = await prisma.warmupAttempt.findFirst({
    where: { userId, taskId: id, revision, variant }, select: { step: true },
  });
  const review = grade.correct
    ? (last?.review === variant && !seen ? null : last?.review ?? null)
    : (variant === "a" ? "b" : "a");
  try {
    return respond(await prisma.warmupAttempt.create({ data: {
      userId, taskId: id, variant, revision, step, submissionId, selected,
      correct: grade.correct, independent: !seen, review,
    } }));
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return replay();
    throw e;
  }
}
