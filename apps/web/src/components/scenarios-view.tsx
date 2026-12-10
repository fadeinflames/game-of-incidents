"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { DIFFICULTY } from "@/lib/labels";
import { useNow } from "./use-now";
import {
  availableCatalogProgress,
  availableCatalogTime,
  CATALOG_PROGRESS,
  CATALOG_TIME,
  matchesCatalogFilters,
  parseCatalogProgress,
  parseCatalogTime,
  shouldShowCatalogFilter,
} from "@/lib/catalog-filters";
import type { Progress } from "./progress-badge";
import { KIND, ScenarioCarousel, ScenarioTile } from "./scenario-carousel";
import styles from "./scenarios.module.css";
import { Wheel } from "./wheel";

export type ScenarioCard = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  type: string;
  difficulty: "JUNIOR" | "MIDDLE" | "SENIOR";
  durationMin: number;
  tags: string[];
  kind: "container" | "kubernetes";
  /** "postmortem": made after a public write-up of a real incident (the scenario declares `sources`) */
  origin: "authored" | "postmortem";
  /** whose incident and when ("Joyent, 27.07.2015"), for a postmortem scenario; never the link or the title of the write-up */
  basedOn: string[];
  /** declared usual startup time; heavy stacks (extra CNI, ingress, Prometheus…) say so on the card */
  startupSec: number | null;
  /** this person's own result; null when never finished an attempt */
  progress: Progress | null;
};

type Format = "tutorial" | "regular";
const FORMAT: Record<Format, string> = { tutorial: "Учебные", regular: "Обычные" };
const formatOf = (s: ScenarioCard): Format => (s.tags.includes("tutorial") ? "tutorial" : "regular");
const normalizeSearch = (text: string) => text.toLowerCase().replaceAll("ё", "е");

type Origin = "all" | ScenarioCard["origin"];
const ORIGINS: { key: Origin; label: string; note: string }[] = [
  { key: "all", label: "Все", note: "" },
  { key: "authored", label: "Авторские", note: "Придуманы авторами платформы и сообщества." },
  { key: "postmortem", label: "Постмортемы", note: "Сделаны по мотивам публичных разборов реальных инцидентов: на карточке написано, чей это инцидент. Ссылка на сам разбор откроется после конца сессии, чтобы не подсказывать причину." },
];

const LEVELS = ["JUNIOR", "MIDDLE", "SENIOR"] as const;
const KINDS = ["container", "kubernetes"] as const;
const FORMATS = ["tutorial", "regular"] as const;
const LEVEL_NOTE: Record<(typeof LEVELS)[number], string> = {
  JUNIOR: "Первые инциденты",
  MIDDLE: "Несколько связанных симптомов",
  SENIOR: "Сеть и каскадные отказы",
};

type Capacity = { all: { active: number; max: number }; kubernetes: { active: number; max: number } };

function updateFilters(changes: Record<string, string[]>) {
  const url = new URL(window.location.href);
  for (const [key, values] of Object.entries(changes)) {
    url.searchParams.delete(key);
    for (const value of values) url.searchParams.append(key, value);
  }
  // Keep this catalogue entry for Back and reload without adding one history entry per keystroke.
  window.history.replaceState(null, "", url);
}

export function ScenariosView({ scenarios, capacity, activeSession, serverNow = Date.now() }: {
  scenarios: ScenarioCard[];
  capacity: Capacity | null;
  activeSession?: { id: string; expiresAt: string | null; scenario: { title: string } } | null;
  serverNow?: number;
}) {
  const params = useSearchParams();
  const tab = params?.get("mode") === "random" ? "random" : "pick";
  const savedQuery = params?.get("q") ?? "";
  const [query, setQuery] = useState(savedQuery);
  const searchRef = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Next can still be committing an earlier URL while the next character is typed.
  useEffect(() => {
    if (document.activeElement !== searchRef.current) setQuery(savedQuery);
  }, [savedQuery]);
  useEffect(() => {
    const restore = () => setQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const origin = ORIGINS.find((o) => o.key === params?.get("origin"))?.key ?? "all";
  const progressFilter = parseCatalogProgress(params?.get("progress"));
  const timeFilter = parseCatalogTime(params?.get("time"));
  const difficulties = useMemo(() => LEVELS.filter((level) => params?.getAll("level").includes(level)), [params]);
  const kinds = useMemo(() => KINDS.filter((kind) => params?.getAll("kind").includes(kind)), [params]);
  const formats = useMemo(() => FORMATS.filter((format) => params?.getAll("format").includes(format)), [params]);

  const pool = useMemo(() => {
    const words = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
    return scenarios.filter((s) => {
      if (origin !== "all" && s.origin !== origin) return false;
      if (difficulties.length && !difficulties.includes(s.difficulty)) return false;
      if (kinds.length && !kinds.includes(s.kind)) return false;
      if (formats.length && !formats.includes(formatOf(s))) return false;
      if (!matchesCatalogFilters(s, progressFilter, timeFilter)) return false;
      const searchable = normalizeSearch([s.title, s.summary, s.slug, s.type, KIND[s.kind], ...s.basedOn, ...s.tags.map((t) => `#${t}`)].join(" "));
      return words.every((word) => searchable.includes(word));
    });
  }, [scenarios, origin, difficulties, kinds, formats, progressFilter, timeFilter, query]);

  const solvedCount = useMemo(() => scenarios.filter((s) => s.progress?.state === "solved").length, [scenarios]);
  const originCount = useMemo(() => ({ all: scenarios.length, authored: scenarios.filter((s) => s.origin === "authored").length, postmortem: scenarios.filter((s) => s.origin === "postmortem").length }), [scenarios]);
  // A shared link can outlive a scenario: keep its selected option available to undo.
  const levelOptions = LEVELS.filter((v) => difficulties.includes(v) || scenarios.some((s) => s.difficulty === v));
  const kindOptions = KINDS.filter((v) => kinds.includes(v) || scenarios.some((s) => s.kind === v));
  const formatOptions = FORMATS.filter((v) => formats.includes(v) || scenarios.some((s) => formatOf(s) === v));
  const availableProgress = useMemo(() => availableCatalogProgress(scenarios), [scenarios]);
  const availableTime = useMemo(() => availableCatalogTime(scenarios), [scenarios]);
  const showProgressFilter = shouldShowCatalogFilter(availableProgress, progressFilter);
  const showTimeFilter = shouldShowCatalogFilter(availableTime, timeFilter);
  const progressOptions = CATALOG_PROGRESS.filter((o) => availableProgress.includes(o.value) || o.value === progressFilter);
  const timeOptions = CATALOG_TIME.filter((o) => availableTime.includes(o.value) || o.value === timeFilter);
  const originOptions = ORIGINS.filter(({ key }) => key === "all" || key === origin || originCount[key] > 0);
  const showOrigins = originOptions.length > 2; // includes "all"
  const hasFacets = levelOptions.length > 1 || kindOptions.length > 1 || formatOptions.length > 1;
  const hasFilters = showOrigins || hasFacets || showProgressFilter || showTimeFilter;
  const hasBeginnerTutorial = scenarios.some((s) => s.difficulty === "JUNIOR" && formatOf(s) === "tutorial");
  const selectedFilters = Number(origin !== "all") + difficulties.length + kinds.length + formats.length + Number(progressFilter !== null) + Number(timeFilter !== null);
  const filtered = Boolean(query || selectedFilters);

  const resetFilters = () => {
    setQuery("");
    updateFilters({ q: [], origin: [], level: [], kind: [], format: [], progress: [], time: [] });
    searchRef.current?.focus();
  };

  const showBeginnerView = () => {
    setQuery("");
    updateFilters({ mode: [], origin: [], q: [], level: ["JUNIOR"], kind: [], format: ["tutorial"], progress: [], time: [] });
  };

  const toggle = (key: string, selected: string[], value: string) => {
    updateFilters({ [key]: selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value] });
  };

  return (
    <div>
      <header className={styles.header}>
        <div>
          <h1>Сценарии</h1>
          <p className="hidden sm:block">Выбери инцидент для тренировки. Таймер пойдёт, когда стенд будет готов.</p>
        </div>
        <div className={styles.modes} role="group" aria-label="Как выбрать сценарий">
          <TabButton active={tab === "pick"} onClick={() => updateFilters({ mode: [] })} testId="tab-pick">
            Выбрать самому
          </TabButton>
          <TabButton active={tab === "random"} onClick={() => updateFilters({ mode: ["random"] })} testId="tab-random">
            Случайный сценарий
          </TabButton>
        </div>
      </header>
      {activeSession && (
        <section aria-label="Текущая сессия" className="panel my-4 flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-xs" style={{ color: "var(--muted)" }}>Текущая сессия</p>
            <p className="font-semibold">{activeSession.scenario.title}</p>
            <ActiveSessionExpiry expiresAt={activeSession.expiresAt} serverNow={serverNow} />
          </div>
          <Link href={`/sessions/${activeSession.id}`} className="btn btn-primary">Продолжить сессию</Link>
        </section>
      )}
      <div className={styles.filters}>
        <div className={styles.searchRow}>
          <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor="scenario-search">
            Поиск сценария
            <input ref={searchRef} id="scenario-search" type="search" placeholder="Например, nginx" className="input w-full text-base font-normal md:text-sm" value={query} onChange={(e) => {
              setQuery(e.target.value);
              updateFilters({ q: e.target.value ? [e.target.value] : [] });
            }} />
          </label>
          {hasFilters && <button type="button" className={styles.filterToggle} data-testid="catalog-filters-toggle" aria-expanded={filtersOpen}
            aria-controls="scenario-filter-options" onClick={() => setFiltersOpen(!filtersOpen)}>
            Фильтры{selectedFilters > 0 && ` · ${selectedFilters}`} <span aria-hidden="true">{filtersOpen ? "▴" : "▾"}</span>
          </button>}
          {hasFilters && <div id="scenario-filter-options" className={styles.filterOptions} data-open={filtersOpen}>
            {(showProgressFilter || showTimeFilter) && <div className={styles.compactFilters}>
              {showProgressFilter && <label>
                <span>Мой прогресс</span>
                <select aria-label="Мой прогресс" className="input" value={progressFilter ?? ""} onChange={(e) => updateFilters({ progress: e.target.value ? [e.target.value] : [] })}>
                  <option value="">Любой</option>
                  {progressOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>}
              {showTimeFilter && <label>
                <span>Время на решение</span>
                <select aria-label="Время на решение" className="input" value={timeFilter ?? ""} onChange={(e) => updateFilters({ time: e.target.value ? [e.target.value] : [] })}>
                  <option value="">Любое</option>
                  {timeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>}
            </div>}
            {showOrigins && (
              <div className={styles.origin} role="group" aria-label="Происхождение">
                {originOptions.map((o) => (
                  <OriginTab key={o.key} active={origin === o.key} onClick={() => updateFilters({ origin: o.key === "all" ? [] : [o.key] })} count={originCount[o.key]} testId={`origin-${o.key}`}>
                    {o.label}
                  </OriginTab>
                ))}
              </div>
            )}
            {showOrigins && origin !== "all" && <p className="text-xs text-muted" data-testid="origin-note">{ORIGINS.find((o) => o.key === origin)?.note}</p>}
            {hasFacets && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              {levelOptions.length > 1 && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Уровень">
                {levelOptions.map((d) => (
                  <Chip key={d} active={difficulties.includes(d)} onClick={() => toggle("level", difficulties, d)}>
                    {DIFFICULTY[d]}
                  </Chip>
                ))}
              </div>}
              {kindOptions.length > 1 && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Тип стенда">
                {kindOptions.map((k) => (
                  <Chip key={k} active={kinds.includes(k)} onClick={() => toggle("kind", kinds, k)}>
                    {KIND[k]}
                  </Chip>
                ))}
              </div>}
              {formatOptions.length > 1 && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Формат">
                {formatOptions.map((f) => (
                  <Chip key={f} active={formats.includes(f)} onClick={() => toggle("format", formats, f)} testId={`filter-${f}`}>
                    {FORMAT[f]}
                  </Chip>
                ))}
              </div>}
            </div>}
          </div>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border)] pt-2 text-xs">
          {/* the count changes with the filter: it is read out, so a screen-reader user hears what the filter did */}
          <span role="status" style={{ color: "var(--muted)" }}>
            Найдено {pool.length} из {scenarios.length}
          </span>
          <span style={{ color: solvedCount > 0 ? "var(--ok)" : "var(--muted)" }} data-testid="solved-count">
            решено {solvedCount} из {scenarios.length}
          </span>
          {filtered && (
            <button type="button" className="min-h-7 underline" style={{ color: "var(--accent)" }} onClick={resetFilters}>Сбросить фильтры</button>
          )}
          {capacity && (
            <span className={styles.capacity} style={{ color: capacity.kubernetes.active >= capacity.kubernetes.max ? "var(--bad)" : "var(--muted)" }} data-testid="capacity" title="Стенды поднимаются на одном сервере; если все слоты заняты, попробуй через несколько минут">
              занято: Kubernetes {capacity.kubernetes.active} из {capacity.kubernetes.max} · всего {capacity.all.active} из {capacity.all.max}
            </span>
          )}
        </div>
      </div>

      {hasBeginnerTutorial && (
        <p className={styles.shortcut} data-testid="start-here">
          <strong>С чего начать?</strong><span className="hidden sm:inline"> Учебные кейсы ведут по расследованию шаг за шагом.</span>{" "}
          <button type="button" onClick={showBeginnerView} data-testid="start-here-apply">Показать учебные Junior</button>
        </p>
      )}
      {pool.length === 0 ? (
        <p className="panel p-5 text-sm" style={{ color: "var(--muted)" }}>
          {scenarios.length ? "Сценариев с такими условиями нет. Измени запрос или сбрось фильтры." : "Доступных для запуска сценариев пока нет."}
        </p>
      ) : tab === "pick" ? (
        <div>
          {LEVELS.map((level) => {
            const items = pool.filter((s) => s.difficulty === level);
            return items.length > 0 && <ScenarioCarousel key={items.map((s) => s.id).join(",")} level={level} note={LEVEL_NOTE[level]} items={items} />;
          })}
        </div>
      ) : (
        <Wheel scenarios={pool} render={(s) => <ScenarioTile s={s} />} />
      )}
      <p className="mt-3 text-xs text-muted sm:hidden" data-testid="mobile-note">Для работы в терминале удобнее клавиатура.</p>
    </div>
  );
}

const ActiveSessionExpiry = memo(function ActiveSessionExpiry({ expiresAt, serverNow }: { expiresAt: string | null; serverNow: number }) {
  const expires = expiresAt ? Date.parse(expiresAt) : NaN;
  // Use the same clock as the stand, without rerendering the catalogue or polling the API.
  const now = useNow(serverNow, Number.isFinite(expires));

  if (!Number.isFinite(expires)) return <p className="mt-1 text-xs text-muted">Срок удаления стенда пока не назначен.</p>;
  const remaining = expires - now;
  if (remaining <= 0) return <p className="mt-1 text-xs text-muted">Плановый срок стенда истёк. Открой сессию, чтобы проверить её статус.</p>;
  if (remaining < 60_000) return <p className="mt-1 text-xs text-muted">До планового удаления стенда меньше минуты.</p>;
  const minutes = Math.ceil(remaining / 60_000);
  const value = minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
  return <p className="mt-1 text-xs text-muted">До планового удаления стенда: {value}</p>;
});

function TabButton({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={styles.mode}
    >
      {children}
    </button>
  );
}

function OriginTab({ active, onClick, children, count, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; count: number; testId: string }) {
  return (
    <button
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={styles.originTab}
    >
      {children}
      <span>{count}</span>
    </button>
  );
}

function Chip({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      aria-pressed={active}
      onClick={onClick}
      data-testid={testId}
      className={styles.filterChip}
    >
      {/* the state is not carried by colour alone (WCAG 1.4.1); a screen reader gets it from aria-pressed */}
      {active && <span aria-hidden="true">✓ </span>}
      {children}
    </button>
  );
}
