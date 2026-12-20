import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@wom/db";
import { parseScenarioContext, parseSources, sourceAttributions, splitSections, TUTORIAL_SUFFIX } from "@wom/scenario";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { ACTIVE_SESSION_STATUSES } from "@/lib/admin";
import { DIFFICULTY, FINAL_SESSION_STATUSES, SESSION_STATUS } from "@/lib/labels";
import { formatDateTime } from "@/lib/format";
import { getCapacity } from "@/lib/capacity";
import { safeCatalogReturnTo } from "@/lib/catalog-filters";
import { isObservabilityScenario } from "@/lib/observability";
import { ProgressBadge, type Progress } from "@/components/progress-badge";
import { CapacityRefresh } from "@/components/capacity-refresh";
import { Markdown } from "@/components/markdown";
import { StartButton } from "@/components/start-button";
import { scenarioCover } from "@/components/scenario-cover";
import { parseEnvironment, parseHints } from "../../scenario-json";
import styles from "./briefing.module.css";

function startupText(sec: number) {
  if (sec < 10) return "несколько секунд";
  if (sec < 90) return `около ${sec} с`;
  return `около ${Math.round(sec / 60)} мин`;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  if (!(await getCurrentUser())) return {};
  const { slug } = await params;
  const s = await prisma.scenario.findUnique({ where: { slug }, select: { title: true, isPublished: true } });
  return s?.isPublished ? { title: s.title } : {};
}

/** The scenario card opened from the catalogue: what the incident is about and what starting it costs.
 *  The stand is created only when the person presses "Запустить" here, never from the list. */
export default async function ScenarioPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<{ returnTo?: string | string[] }> }) {
  const user = await requireUser();
  const { slug } = await params;
  const query: { returnTo?: string | string[] } = searchParams ? await searchParams : {};
  const s = await prisma.scenario.findUnique({
    where: { slug },
    select: { id: true, slug: true, title: true, summary: true, briefMd: true, type: true, difficulty: true, durationMin: true, tags: true, isPublished: true, contextJson: true, hintsJson: true, environmentJson: true, sourcesJson: true },
  });
  const env = s ? parseEnvironment(s.environmentJson) : null;
  if (!s || !s.isPublished || !env) notFound();

  const isK8s = env.kind === "kubernetes";
  const ctx = parseScenarioContext(s.contextJson);
  const handout = splitSections(s.briefMd ?? "").sections.find(({ title }) => title === "Памятка дежурного");
  const hints = parseHints(s.hintsJson);
  const startupSec = env.startup?.expectedSec ?? (isK8s ? 60 : 5);
  const ttlMin = env.ttlMin ?? 45;
  const isTutorial = s.tags.includes("tutorial");
  // whose incident it is based on; the link to the write-up belongs to the finished session
  const fromPostmortem = parseSources(s.sourcesJson).length > 0;
  const basedOn = sourceAttributions(s.sourcesJson);

  const twinSlug = s.slug.endsWith(TUTORIAL_SUFFIX) ? s.slug.slice(0, -TUTORIAL_SUFFIX.length) : s.slug + TUTORIAL_SUFFIX;
  const [twin, active, capacity, solvedBest, lastAttempt] = await Promise.all([
    prisma.scenario.findFirst({ where: { slug: twinSlug, isPublished: true }, select: { slug: true } }),
    prisma.trainingSession.findFirst({
      where: { userId: user.id, status: { in: [...ACTIVE_SESSION_STATUSES] } },
      select: { id: true, scenario: { select: { title: true } }, material: { select: { title: true } } },
    }),
    getCapacity(),
    prisma.trainingSession.aggregate({ where: { userId: user.id, scenarioId: s.id, status: "FINISHED" }, _count: { _all: true }, _max: { score: true } }),
    prisma.trainingSession.findFirst({
      where: { userId: user.id, scenarioId: s.id, status: { in: [...FINAL_SESSION_STATUSES] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, status: true, createdAt: true, score: true, checkAttempts: true },
    }),
  ]);
  const progress: Progress | null = solvedBest._count._all > 0 ? { state: "solved", score: solvedBest._max.score } : lastAttempt ? { state: "tried", score: null } : null;
  const full = capacity ? capacity.all.active >= capacity.all.max || (isK8s && capacity.kubernetes.active >= capacity.kubernetes.max) : false;
  const grafanaFull = Boolean(isObservabilityScenario(s.slug) && capacity?.grafana && capacity.grafana.max !== null && capacity.grafana.active >= capacity.grafana.max);
  const returnTo = safeCatalogReturnTo(Array.isArray(query.returnTo) ? query.returnTo[0] : query.returnTo);

  return (
    <div data-testid="scenario-detail">
      <p className="mb-5 text-sm">
        {returnTo && <><Link href={returnTo} className="text-muted hover:text-fg" data-testid="back-to-results">← К результатам</Link><span className="px-2 text-muted" aria-hidden="true">·</span></>}
        <Link href="/scenarios" className="text-muted hover:text-fg">Все сценарии</Link>
      </p>
      <div className={styles.layout}>
        <header className={styles.heading}>
          <h1>{s.title}</h1>
          <div className="scenario-meta mt-4">
            <span>{isK8s ? "Kubernetes" : "Linux‑хост"}</span>
            <span aria-hidden="true">·</span>
            <span><span aria-hidden="true">≈</span><span className="sr-only">На решение около </span>{s.durationMin} мин</span>
            <span aria-hidden="true">·</span>
            <span>{DIFFICULTY[s.difficulty]}</span>
            {isTutorial && <><span aria-hidden="true">·</span><span>Учебный</span></>}
            <ProgressBadge progress={progress} />
          </div>
          <p className={styles.summary}>{s.summary}</p>
          {lastAttempt && (
            <section aria-label="Последняя попытка" className={styles.attempt} data-testid="last-attempt">
              <div>
                <h2>Последняя попытка <time dateTime={lastAttempt.createdAt.toISOString()}>{formatDateTime(lastAttempt.createdAt)}</time></h2>
                <p>
                  {SESSION_STATUS[lastAttempt.status]}
                  {lastAttempt.score != null && <> · {lastAttempt.score} из 100</>}
                  {lastAttempt.checkAttempts > 0 && <> · проверок {lastAttempt.checkAttempts}</>}
                </p>
              </div>
              <Link href={`/sessions/${lastAttempt.id}`} prefetch={false}>
                {lastAttempt.status === "FAILED" ? "Открыть итоги" : "Открыть разбор"} <span aria-hidden="true">→</span>
              </Link>
            </section>
          )}
          {handout?.md && <a className="mt-3 inline-block text-sm" href="#handout">Открыть памятку дежурного ↓</a>}
        </header>

        <aside id="session-actions" className={styles.launch} aria-label="Параметры и запуск тренировки">
          <div aria-hidden="true" className={`${styles.cover} ${scenarioCover(s.tags, isK8s ? "kubernetes" : "container")}`} />
          <h2>Перед запуском</h2>
          <dl className={styles.specs}>
            <Row k="Тема" v={s.type} />
            <Row k="Подъём" v={startupText(startupSec)} />
            <Row k="Стенд живёт" v={`${ttlMin} мин`} />
              {isObservabilityScenario(s.slug) && <Row k="Наблюдаемость" v="Grafana с метриками и логами на время сессии" />}
              {isObservabilityScenario(s.slug) && capacity?.grafana && <Row k="Grafana сейчас" v={grafanaFull ? "Свободных слотов нет; обнови страницу или выбери другой сценарий" : capacity.grafana.max === null ? "Доступна" : `Доступно · свободно ${capacity.grafana.max - capacity.grafana.active}`} />}
            <Row k="Подсказки" v={hints.length ? hints.map((h) => (h.penalty ? `−${h.penalty}` : "бесплатно")).join(", ") : "нет"} />
          </dl>
          {env.startup?.note && <p className="mt-3 text-xs text-muted">{env.startup.note}</p>}
          <div className="mt-5">
            {active ? (
              <div className="flex flex-col gap-3 text-sm" data-testid="active-session-note">
                <p>У тебя уже идёт сессия <strong>«{active.material?.title ?? active.scenario.title}»</strong>. Одновременно можно держать один стенд.</p>
                <Link className="btn btn-primary justify-center" href={`/sessions/${active.id}`}>
                  Вернуться к сессии
                </Link>
              </div>
            ) : (
              <>
                <StartButton scenarioId={s.id} />
                <p className="mt-3 text-xs leading-relaxed" style={{ color: full ? "var(--bad)" : "var(--muted)" }} data-testid="start-note">
                  {full
                    ? "Сейчас все слоты заняты. При попытке запуска появится оценка времени ожидания."
                    : grafanaFull ? "Слоты Grafana сейчас заняты. Обнови страницу или выбери сценарий без Grafana. Сервер повторно проверит доступность при запуске."
                    : "Таймер начнётся, когда окружение будет готово. Во время запуска стенд можно остановить."}
                </p>
                {(full || grafanaFull) && <div className="mt-3 flex flex-wrap items-center gap-3"><CapacityRefresh /><Link href="/scenarios?available=1" className="text-sm underline">Показать свободные стенды</Link></div>}
              </>
            )}
          </div>
        </aside>

        <div className={styles.body}>
          {(ctx.infra || ctx.setup || ctx.time || (ctx.services?.length ?? 0) > 0) && (
            <section>
              <h2>Обстановка</h2>
              <dl className={styles.context}>
                {ctx.time && <Row k="Когда" v={ctx.time} />}
                {ctx.infra && <Row k="Где" v={ctx.infra} />}
                {(ctx.services?.length ?? 0) > 0 && <Row k="Сервисы" v={ctx.services!.join(", ")} />}
                {ctx.setup && <Row k="Что было до" v={ctx.setup} />}
              </dl>
            </section>
          )}

          {handout?.md && (
            <section id="handout" aria-labelledby="handout-title" className="min-w-0 scroll-mt-4">
              <h2 id="handout-title">{handout.title}</h2>
              <div className="prose-wom mt-2 text-sm [&_td_code]:whitespace-normal">
                <Markdown>{handout.md}</Markdown>
              </div>
            </section>
          )}

          {fromPostmortem && (
            <section data-testid="based-on">
              <h2>По мотивам реального инцидента</h2>
              {basedOn.length > 0 && <ul className="mt-2 text-sm">{basedOn.map((b) => <li key={b}>{b}</li>)}</ul>}
              <p className="mt-2 text-xs text-muted">Ссылка на оригинальный разбор откроется после сессии. В нём названа причина сбоя.</p>
            </section>
          )}
          <section>
            <h2>Как это устроено</h2>
            <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-sm leading-relaxed marker:text-muted">
              <li>По кнопке «Запустить» для тебя поднимается отдельный стенд, уже сломанный. Таймер пойдёт, когда стенд будет готов.</li>
              <li>В браузере откроется терминал и бриф: что известно, что нужно починить и какие есть ограничения.</li>
              <li>«Проверить» оценивает результат, а не способ. Пока не решено, проверять можно сколько угодно раз.</li>
              <li>Когда проверка пройдена, сессия завершается и стенд удаляется. То же будет, если нажать «Сдаться»: откроется разбор с эталонным решением.</li>
            </ol>
            {isTutorial && (
              <p className="mt-3 text-sm" style={{ color: "var(--muted)" }}>
                В учебной версии есть панель «Нужна помощь?»: этапы диагностики открываются по одному и объясняют, зачем нужна каждая команда.
              </p>
            )}
            {twin && (
              <p className="mt-3 text-sm">
                {isTutorial ? "Уже уверенно чувствуешь себя в теме? " : "Нужна поддержка по шагам? "}
                <Link href={`/scenarios/${twin.slug}`} data-testid="scenario-twin">
                  {isTutorial ? "Открыть обычную версию без этапов помощи" : "Открыть учебную версию с этапами помощи"}
                </Link>
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt style={{ color: "var(--muted)" }}>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}
