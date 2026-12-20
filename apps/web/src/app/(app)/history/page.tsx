import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@wom/db";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { ACTIVE_SESSION_STATUSES, isFinalSessionStatus, SESSION_STATUS } from "@/lib/labels";
import { Badge, SESSION_TONE } from "@/components/badge";
import {
  HISTORY_OUTCOMES,
  HISTORY_PAGE_SIZE,
  historyFirstPageHref,
  historyPageHref,
  historyPageWhere,
  historyWhere,
  type HistoryTitle,
  parseHistoryParams,
} from "@/lib/history-query";

const OUTCOME_LABEL: Record<(typeof HISTORY_OUTCOMES)[number], string> = {
  all: "Все исходы",
  solved: "Решено",
  stopped: "Остановлено",
  expired: "Время вышло",
  failed: "Ошибка стенда",
  active: "В процессе",
};

function duration(a: Date | null, b: Date | null, status: string) {
  const active = (ACTIVE_SESSION_STATUSES as readonly string[]).includes(status);
  if (!a) return active ? "Запуск" : "—";
  if (!b) return active ? "Идёт" : "—";
  const seconds = Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));
  return `${Math.floor(seconds / 60)} мин ${seconds % 60} с`;
}

function sessionAction(session: { id: string; status: string }) {
  if ((ACTIVE_SESSION_STATUSES as readonly string[]).includes(session.status)) {
    return { label: "Продолжить", testId: "history-continue", className: "btn btn-primary" };
  }
  if (session.status === "FINISHED") {
    return { label: "Разбор", testId: "history-results", className: "btn" };
  }
  return { label: "Итоги", testId: "history-results", className: "btn" };
}

export const metadata: Metadata = { title: "История тренировок" };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const filters = parseHistoryParams(await searchParams);
  const titles = filters.q ? await prisma.$queryRaw<HistoryTitle[]>`
    SELECT t."scenarioId", t."materialId", COALESCE(m.title, s.title) AS title
    FROM (SELECT DISTINCT "scenarioId", "materialId" FROM "TrainingSession" WHERE "userId" = ${user.id}) t
    JOIN "Scenario" s ON s.id = t."scenarioId"
    LEFT JOIN "ScenarioMaterial" m ON m.id = t."materialId"
  ` : [];
  const filterWhere = historyWhere(user.id, filters.q, filters.outcome, titles);
  const baseWhere = historyPageWhere(filterWhere, filters.cursor, filters.direction);

  const [totalSessions, solvedScenarios, solvedWithoutHints, matchingSessions, rows] = await Promise.all([
    prisma.trainingSession.count({ where: { userId: user.id } }),
    prisma.trainingSession.groupBy({
      by: ["scenarioId"],
      where: { userId: user.id, status: "FINISHED" },
    }),
    prisma.trainingSession.count({
      where: { userId: user.id, status: "FINISHED", hintsUsed: { isEmpty: true } },
    }),
    prisma.trainingSession.count({ where: filterWhere }),
    prisma.trainingSession.findMany({
      where: baseWhere,
      orderBy: filters.direction === "prev" ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_PAGE_SIZE + 1,
      // explicit fields: a whole row carries the runtime handle (kubeconfig) of the stand
      select: {
        id: true,
        status: true,
        createdAt: true,
        readyAt: true,
        finishedAt: true,
        hintsUsed: true,
        checkAttempts: true,
        score: true,
        scenario: { select: { title: true, slug: true, isPublished: true } },
        material: { select: { title: true } },
      },
    }),
  ]);

  const hasExtra = rows.length > HISTORY_PAGE_SIZE;
  const visibleRows = rows.slice(0, HISTORY_PAGE_SIZE);
  const sessions = filters.direction === "prev" ? visibleRows.reverse() : visibleRows;
  const hasPrevious = sessions.length > 0 && (filters.direction === "prev" ? hasExtra : Boolean(filters.cursor));
  const hasNext = sessions.length > 0 && (filters.direction === "prev" ? Boolean(filters.cursor) : hasExtra);
  const isFiltered = filters.q !== "" || filters.outcome !== "all";

  const params = { q: filters.q, outcome: filters.outcome };
  const firstPageHref = historyFirstPageHref(params);
  const previousHref = hasPrevious && sessions[0]
    ? historyPageHref(params, { createdAt: sessions[0].createdAt, id: sessions[0].id }, "prev")
    : null;
  const nextHref = hasNext && sessions[sessions.length - 1]
    ? historyPageHref(params, { createdAt: sessions[sessions.length - 1].createdAt, id: sessions[sessions.length - 1].id }, "next")
    : null;

  return (
    <div className="space-y-6" data-testid="history-page">
      <header className="space-y-3">
        <h1 className="text-3xl font-bold">История тренировок</h1>
        <p className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-muted" data-testid="history-progress">
          <span>Всего тренировок <strong className="text-fg">{totalSessions}</strong></span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span>Решено сценариев <strong className="text-fg">{solvedScenarios.length}</strong></span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span>Побед без подсказок <strong className="text-fg">{solvedWithoutHints}</strong></span>
        </p>
      </header>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mt-1 text-sm text-muted">{matchingSessions} {plural(matchingSessions, "запись", "записи", "записей")}</p>
          </div>
          <form action="/history" method="get" className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end" role="search">
            <label className="min-w-0 flex-1 text-xs font-medium text-muted sm:w-64">
              Сценарий
              <input
                type="search"
                name="q"
                defaultValue={filters.q}
                maxLength={80}
                placeholder="Часть названия"
                aria-label="Поиск по названию сценария"
                className="input mt-1 w-full"
                data-testid="history-search"
              />
            </label>
            <label className="text-xs font-medium text-muted sm:w-44">
              Исход
              <select name="outcome" defaultValue={filters.outcome} className="input mt-1 w-full" data-testid="history-outcome">
                {HISTORY_OUTCOMES.map((outcome) => <option key={outcome} value={outcome}>{OUTCOME_LABEL[outcome]}</option>)}
              </select>
            </label>
            <button type="submit" className="btn btn-primary" data-testid="history-filter">Показать</button>
            {isFiltered && <Link href="/history" className="btn text-center" data-testid="history-reset">Сбросить</Link>}
          </form>
        </div>

        {sessions.length === 0 ? (
          filters.cursor && matchingSessions > 0 ? (
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-5" data-testid="history-stale-cursor">
              <p>Эта страница истории уже недоступна. Вернись к началу списка с теми же фильтрами.</p>
              <Link href={firstPageHref} className="btn btn-primary" data-testid="history-first-page">К первой странице</Link>
            </div>
          ) : isFiltered ? (
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-5" data-testid="history-empty-filtered">
              <p>По этим условиям тренировок нет. Измени поиск или сбрось фильтры.</p>
              <Link href="/history" className="btn btn-primary" data-testid="history-reset-empty">Сбросить фильтры</Link>
            </div>
          ) : (
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-5">
              <p>Ты пока не запускал сценарии.</p>
              <Link href="/scenarios" className="btn btn-primary">Выбрать первый сценарий</Link>
            </div>
          )
        ) : (
          <>
            <div className="space-y-3 lg:hidden" data-testid="history-mobile">
              {sessions.map((session) => {
                const action = sessionAction(session);
                return (
                  <article key={session.id} className="panel space-y-3 p-4" data-testid="history-session">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-muted">{formatDateTime(session.createdAt)}</p>
                        <Link className="mt-1 block font-semibold" href={`/sessions/${session.id}`}>{session.material?.title ?? session.scenario.title}</Link>
                      </div>
                      <Badge tone={SESSION_TONE[session.status]}>{SESSION_STATUS[session.status]}</Badge>
                    </div>
                    <p className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted">
                      <span>{duration(session.readyAt, session.finishedAt, session.status)}</span>
                      <span>{session.hintsUsed.length} {plural(session.hintsUsed.length, "подсказка", "подсказки", "подсказок")}</span>
                      <span>{session.checkAttempts} {plural(session.checkAttempts, "проверка", "проверки", "проверок")}</span>
                      {session.score != null && <span>{session.score} {plural(session.score, "балл", "балла", "баллов")}</span>}
                    </p>
                    <SessionActions session={session} action={action} />
                  </article>
                );
              })}
            </div>

            <div className="panel hidden overflow-x-auto lg:block">
              <table className="table">
                <caption className="sr-only">Твои сессии, новые сверху</caption>
                <thead>
                  <tr>
                    <th scope="col">Дата</th>
                    <th scope="col">Сценарий</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Время</th>
                    <th scope="col">Подсказки</th>
                    <th scope="col">Проверок</th>
                    <th scope="col">Баллы</th>
                    <th scope="col"><span className="sr-only">Действия</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((session) => {
                    const action = sessionAction(session);
                    return (
                      <tr key={session.id}>
                        <td className="whitespace-nowrap">{formatDateTime(session.createdAt)}</td>
                        <td><Link href={`/sessions/${session.id}`}>{session.material?.title ?? session.scenario.title}</Link></td>
                        <td><Badge tone={SESSION_TONE[session.status]}>{SESSION_STATUS[session.status]}</Badge></td>
                        <td className="whitespace-nowrap">{duration(session.readyAt, session.finishedAt, session.status)}</td>
                        <td>{session.hintsUsed.length}</td>
                        <td>{session.checkAttempts}</td>
                        <td>{session.score ?? "—"}</td>
                        <td className="whitespace-nowrap">
                          <SessionActions session={session} action={action} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {(previousHref || nextHref) && (
              <nav aria-label="Страницы истории" className="flex justify-between gap-3" data-testid="history-pagination">
                {previousHref ? <Link href={previousHref} className="btn" data-testid="history-previous">← Новее</Link> : <span />}
                {nextHref ? <Link href={nextHref} className="btn" data-testid="show-more">Старее →</Link> : <span />}
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function SessionActions({ session, action }: { session: { id: string; status: string; scenario: { slug: string; isPublished: boolean } }; action: { label: string; testId: string; className: string } }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Link href={`/sessions/${session.id}`} className={`${action.className} no-underline`} data-testid={action.testId}>{action.label}</Link>
      {session.scenario.isPublished && isFinalSessionStatus(session.status) && (
        <Link href={`/scenarios/${session.scenario.slug}`} data-testid="history-retry">Повторить</Link>
      )}
    </div>
  );
}

function plural(value: number, one: string, few: string, many: string) {
  const last = value % 10;
  const tens = value % 100;
  return last === 1 && tens !== 11 ? one : last >= 2 && last <= 4 && (tens < 12 || tens > 14) ? few : many;
}
