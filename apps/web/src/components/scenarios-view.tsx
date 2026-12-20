"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { DIFFICULTY } from "@/lib/labels";
import { useNow } from "./use-now";
import { useCatalogEvents } from "./use-catalog-events";
import {
  availableCatalogProgress,
  availableCatalogTime,
  CATALOG_PROGRESS,
  CATALOG_TIME,
  matchesCatalogFilters,
  catalogSearchScore,
  parseCatalogProgress,
  parseCatalogTime,
  shouldShowCatalogFilter,
} from "@/lib/catalog-filters";
import type { Progress } from "./progress-badge";
import { KIND, ScenarioCarousel, ScenarioTile } from "./scenario-carousel";
import styles from "./scenarios.module.css";
import { Wheel } from "./wheel";
import { Practice } from "./practice";

export type ScenarioOption = { id: string; slug: string; title: string; summary: string; tags: string[]; format: "regular" | "tutorial"; durationMin: number; progress: Progress | null; grafana: boolean };
export type CatalogCapacity = { all: { active: number; max: number }; kubernetes: { active: number; max: number }; grafana?: { active: number; max: number | null } };

export type ScenarioCard = {
  id: string;
  favoriteId?: string;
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
  /** ordinary and teaching versions of the same incident; each keeps its own route and progress */
  options?: ScenarioOption[];
  grafana?: boolean;
};

type Format = "tutorial" | "regular";
const FORMAT: Record<Format, string> = { tutorial: "Учебные", regular: "Обычные" };
const optionsOf = (s: ScenarioCard): ScenarioOption[] => s.options ?? [{ id: s.id, slug: s.slug, title: s.title, summary: s.summary, tags: s.tags, format: s.tags.includes("tutorial") ? "tutorial" : "regular", durationMin: s.durationMin, progress: s.progress, grafana: Boolean(s.grafana) }];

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


function updateFilters(changes: Record<string, string[]>) {
  const url = new URL(window.location.href);
  for (const [key, values] of Object.entries(changes)) {
    url.searchParams.delete(key);
    for (const value of values) url.searchParams.append(key, value);
  }
  // Keep this catalogue entry for Back and reload without adding one history entry per keystroke.
  window.history.replaceState(null, "", url);
}

export function ScenariosView({ scenarios, capacity, activeSession, userId, serverNow = Date.now(), warmups = true }: {
  scenarios: ScenarioCard[];
  capacity: CatalogCapacity | null;
  userId?: string;
  activeSession?: { id: string; expiresAt: string | null; scenario: { title: string } } | null;
  serverNow?: number;
  warmups?: boolean;
}) {
  const params = useSearchParams();
  const favoritesOnly = params?.get("favorites") === "1";
  const router = useRouter();
  const tab = params?.get("mode") === "random" ? "random" : "pick";
  const savedQuery = (params?.get("q") ?? "").slice(0, 160);
  const [query, setQuery] = useState(savedQuery);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [theme, setTheme] = useState<"system" | "light" | "dark" | null>(null);
  const [recent, setRecent] = useState<{id:string;slug:string;scenarioTitle:string;status:string;createdAt:string}[]>([]);
  useEffect(() => {
    let active = true;
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(`wom:favorites:${userId ?? "anonymous"}`) ?? "[]");
      setFavorites(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
    } catch { setFavorites([]); }
    try { const saved = localStorage.getItem("wom:theme"); setTheme(saved === "light" || saved === "dark" ? saved : "system"); } catch { setTheme("system"); }
    setRecent([]);
    fetch("/api/v1/history?outcome=all", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => { if (active) setRecent((d?.data?.items ?? []).slice(0, 3)); }).catch(() => {});
    return () => { active = false; };
  }, [userId]);
  useEffect(() => {
    if (theme === null) return;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("wom:theme", theme); } catch { /* applies for this page */ }
  }, [theme]);
  useEffect(() => {
    const syncTheme = (event: StorageEvent) => {
      if (event.key !== "wom:theme") return;
      const saved = event.newValue;
      setTheme(saved === "light" || saved === "dark" ? saved : "system");
    };
    window.addEventListener("storage", syncTheme);
    return () => window.removeEventListener("storage", syncTheme);
  }, []);
  const toggleFavorite = (id: string) => {
    const old = favorites;
    const next = old.includes(id) ? old.filter((x) => x !== id) : [...old, id];
    try { localStorage.setItem(`wom:favorites:${userId ?? "anonymous"}`, JSON.stringify(next)); } catch { /* keep in memory */ }
    setFavorites(next);
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Next can still be committing an earlier URL while the next character is typed.
  useEffect(() => {
    if (document.activeElement !== searchRef.current) setQuery(savedQuery);
  }, [savedQuery]);
  useEffect(() => {
    const restore = () => setQuery((new URLSearchParams(window.location.search).get("q") ?? "").slice(0, 160));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const origin = ORIGINS.find((o) => o.key === params?.get("origin"))?.key ?? "all";
  const progressFilter = parseCatalogProgress(params?.get("progress"));
  const timeFilter = parseCatalogTime(params?.get("time"));
  const grafanaOnly = params?.get("grafana") === "1";
  const availableOnly = params?.get("available") === "1";
  const difficulties = useMemo(() => LEVELS.filter((level) => params?.getAll("level").includes(level)), [params]);
  const kinds = useMemo(() => KINDS.filter((kind) => params?.getAll("kind").includes(kind)), [params]);
  const formats = useMemo(() => FORMATS.filter((format) => params?.getAll("format").includes(format)), [params]);
  const technologies = useMemo(() => params?.getAll("technology") ?? [], [params]);
  const technologyOptions = [...new Set(scenarios.flatMap((s) => s.tags))].filter((t) => t !== "tutorial").sort();

  const pool = useMemo(() => {
    return scenarios.map((scenario) => {
      if (availableOnly && capacity && (capacity.all.active >= capacity.all.max ||
        (scenario.kind === "kubernetes" && capacity.kubernetes.active >= capacity.kubernetes.max))) return null;
      const options = optionsOf(scenario);
      const eligibleOptions = options.filter((option) =>
        (!availableOnly || !option.grafana || !capacity?.grafana || capacity.grafana.max === null || capacity.grafana.active < capacity.grafana.max) &&
        (!formats.length || formats.includes(option.format)) &&
        matchesCatalogFilters({ durationMin: option.durationMin, progress: option.progress }, progressFilter, timeFilter) &&
        (!grafanaOnly || option.grafana));
      if (!eligibleOptions.length) return null;
      const s = scenario;
      if (origin !== "all" && s.origin !== origin) return null;
      if (difficulties.length && !difficulties.includes(s.difficulty)) return null;
      if (kinds.length && !kinds.includes(s.kind)) return null;
      if (technologies.length && !technologies.some((t) => s.tags.includes(t))) return null;
      const ranked = eligibleOptions.map((option) => {
        const labels = [s.type, KIND[s.kind], DIFFICULTY[s.difficulty], s.origin === "postmortem" ? "постмортем postmortem" : "авторский authored", option.format === "tutorial" ? "учебный учебные обучение tutorial" : "обычный обычные regular", ...option.tags.map((t) => `#${t}`)].join(" ");
        return { option, score: catalogSearchScore(query, { title: option.title, slug: option.slug, labels, details: [option.summary, ...s.basedOn].join(" "), capabilities: option.grafana ? "Grafana графана" : "" }) };
      }).filter((entry): entry is { option: ScenarioOption; score: number } => entry.score !== null)
        .sort((a, b) => a.score - b.score);
      const preferred = ranked[0]?.option ?? eligibleOptions[0]!;
      if (!ranked.length && query) return null;
      if (favoritesOnly && !favorites.includes(s.id)) return null;
      return {
        ...s,
        id: preferred.id,
        favoriteId: scenario.id,
        slug: preferred.slug,
        title: preferred.title,
        summary: preferred.summary,
        tags: preferred.tags,
        durationMin: preferred.durationMin,
        progress: preferred.progress,
        grafana: preferred.grafana,
        options: eligibleOptions,
        _score: ranked[0]?.score ?? 0,
      };
    }).filter(item => item !== null)
      .sort((a, b) => a._score - b._score);
  }, [scenarios, origin, difficulties, kinds, formats, progressFilter, timeFilter, grafanaOnly, availableOnly, capacity, query, favoritesOnly, favorites, technologies]);

  const solvedCount = useMemo(() => scenarios.filter((s) => optionsOf(s).some((o) => o.progress?.state === "solved")).length, [scenarios]);
  const originCount = useMemo(() => ({ all: scenarios.length, authored: scenarios.filter((s) => s.origin === "authored").length, postmortem: scenarios.filter((s) => s.origin === "postmortem").length }), [scenarios]);
  // A shared link can outlive a scenario: keep its selected option available to undo.
  const levelOptions = LEVELS.filter((v) => difficulties.includes(v) || scenarios.some((s) => s.difficulty === v));
  const kindOptions = KINDS.filter((v) => kinds.includes(v) || scenarios.some((s) => s.kind === v));
  const formatOptions = FORMATS.filter((v) => formats.includes(v) || scenarios.some((s) => optionsOf(s).some((o) => o.format === v)));
  const hasGrafana = scenarios.some((s) => optionsOf(s).some((o) => o.grafana));
  const availableProgress = useMemo(() => availableCatalogProgress(scenarios.flatMap(optionsOf)), [scenarios]);
  const availableTime = useMemo(() => availableCatalogTime(scenarios.flatMap(optionsOf)), [scenarios]);
  const showProgressFilter = shouldShowCatalogFilter(availableProgress, progressFilter);
  const showTimeFilter = shouldShowCatalogFilter(availableTime, timeFilter);
  const progressOptions = CATALOG_PROGRESS.filter((o) => availableProgress.includes(o.value) || o.value === progressFilter);
  const timeOptions = CATALOG_TIME.filter((o) => availableTime.includes(o.value) || o.value === timeFilter);
  const originOptions = ORIGINS.filter(({ key }) => key === "all" || key === origin || originCount[key] > 0);
  const showOrigins = originOptions.length > 2; // includes "all"
  const showTechnology = technologies.length > 0 || technologyOptions.some((tag) => scenarios.some((scenario) => !scenario.tags.includes(tag)));
  const hasFacets = showTechnology || levelOptions.length > 1 || kindOptions.length > 1 || formatOptions.length > 1 || hasGrafana || Boolean(capacity) || availableOnly;
  const hasFilters = showOrigins || hasFacets || showProgressFilter || showTimeFilter;
  const hasBeginnerTutorial = scenarios.some((s) => s.difficulty === "JUNIOR" && optionsOf(s).some((o) => o.format === "tutorial"));
  const selectedFilters = Number(origin !== "all") + difficulties.length + kinds.length + formats.length + technologies.length + Number(progressFilter !== null) + Number(timeFilter !== null) + Number(grafanaOnly) + Number(availableOnly) + Number(favoritesOnly);
  const filtered = Boolean(query || selectedFilters);
  const recordSelection = useCatalogEvents(query, pool.length);

  const resetFilters = () => {
    setQuery("");
    updateFilters({ q: [], origin: [], level: [], kind: [], format: [], technology: [], progress: [], time: [], grafana: [], available: [], favorites: [] });
    searchRef.current?.focus();
  };

  const showBeginnerView = () => {
    setQuery("");
    updateFilters({ mode: [], origin: [], q: [], level: ["JUNIOR"], kind: [], format: ["tutorial"], progress: [], time: [], grafana: [], available: [] });
  };

  const toggle = (key: string, selected: string[], value: string) => {
    updateFilters({ [key]: selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value] });
  };

  return (
    <div onClickCapture={recordSelection}>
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
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs sm:justify-end" role="group" aria-label="Тема оформления">
        <span>Тема</span>
        {([ ["system", "Системная"], ["light", "Светлая"], ["dark", "Тёмная"] ] as const).map(([value, label]) =>
          <button key={value} type="button" className="btn min-h-11 px-2 py-1 aria-pressed:border-accent aria-pressed:bg-[var(--panel-2)] aria-pressed:font-bold" aria-pressed={theme === value || (theme === null && value === "system")} onClick={() => setTheme(value)}>{label}</button>
        )}
      </div>
      {warmups && <Practice />}
      {warmups && <h2 className="mt-4 text-base font-semibold">Инцидент · время по сценарию</h2>}
      {recent.length > 0 && <section className="my-3" aria-label="Недавние попытки"><h3 className="mb-2 text-sm font-semibold">Недавние попытки</h3><ul className="flex gap-2 overflow-x-auto pb-2">{recent.map((r) => <li key={r.id} className="shrink-0"><Link className="btn max-w-[75vw]" href={`/sessions/${r.id}`}>{r.scenarioTitle} · {new Date(r.createdAt).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC"}</Link></li>)}</ul></section>}
      <div className={styles.filters}>
        <div className="py-2"><button className="btn" type="button" aria-pressed={favoritesOnly} onClick={() => updateFilters({ favorites: favoritesOnly ? [] : ["1"] })}>★ Избранное{favorites.length ? ` · ${favorites.length}` : ""}</button></div>
        <div className={styles.searchRow}>
          <label className="flex flex-col gap-1.5 text-sm font-semibold" htmlFor="scenario-search">
            Поиск сценария
            <input ref={searchRef} id="scenario-search" type="search" maxLength={160} placeholder="Например, nginx" className="input w-full text-base font-normal md:text-sm" value={query} onChange={(e) => {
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
              {showTechnology && <div className="flex max-h-24 flex-wrap items-center gap-2 overflow-y-auto" role="group" aria-label="Технологии">{technologyOptions.map(t => <Chip key={t} active={technologies.includes(t)} onClick={() => toggle("technology", technologies, t)}>{t}</Chip>)}</div>}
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
              {hasGrafana && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Наблюдаемость">
                <Chip active={grafanaOnly} onClick={() => updateFilters({ grafana: grafanaOnly ? [] : ["1"] })}>С Grafana</Chip>
              </div>}
              {(capacity || availableOnly) && <Chip active={availableOnly} onClick={() => updateFilters({ available: availableOnly ? [] : ["1"] })}>Есть свободные слоты</Chip>}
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
            <span className={styles.capacity} data-testid="capacity" title="Стенды поднимаются на одном сервере; состояние может измениться до запуска">
              занято: всего {capacity.all.active} из {capacity.all.max} · Kubernetes {capacity.kubernetes.active} из {capacity.kubernetes.max}
              {hasGrafana && capacity.grafana && <> · Grafana {capacity.grafana.active}{capacity.grafana.max !== null && ` из ${capacity.grafana.max}`}</>}
              <button type="button" className="ml-2 underline" onClick={() => router.refresh()}>Обновить</button>
            </span>
          )}
        </div>
      </div>

      {availableOnly && <p className="mb-4 text-sm text-muted" role="status">
        {capacity ? "Показаны сценарии со свободными слотами на момент обновления." : "Доступность неизвестна. Показаны все подходящие сценарии."}{" "}
        <button type="button" className="min-h-8 underline" onClick={() => router.refresh()}>Обновить доступность</button>
      </p>}
      {hasBeginnerTutorial && !filtered && (
        <p className={styles.shortcut} data-testid="start-here">
          <strong>С чего начать?</strong><span className="hidden sm:inline"> Учебные кейсы ведут по расследованию шаг за шагом.</span>{" "}
          <button type="button" onClick={showBeginnerView} data-testid="start-here-apply">Показать учебные Junior</button>
        </p>
      )}
      {pool.length === 0 ? (
        <p className="panel p-5 text-sm" style={{ color: "var(--muted)" }}>
          {scenarios.length ? "Сценариев с такими условиями нет. Измени запрос или сбрось фильтры." : "Доступных для запуска сценариев пока нет."}
        </p>
      ) : tab === "pick" && query.trim() ? (
        <ScenarioCarousel key={pool.map(s => s.id).join(",")} level="SEARCH" note="Сначала ближайшие совпадения" items={pool} capacity={capacity} favorites={favorites} onToggleFavorite={toggleFavorite} />
      ) : tab === "pick" ? (
        <div>
          {LEVELS.map((level) => {
            const items = pool.filter((s) => s.difficulty === level);
            return items.length > 0 && <ScenarioCarousel key={items.map((s) => s.id).join(",")} level={level} note={LEVEL_NOTE[level]} items={items} capacity={capacity} favorites={favorites} onToggleFavorite={toggleFavorite} />;
          })}
        </div>
      ) : (
        <Wheel scenarios={pool} render={(s) => <ScenarioTile s={s} capacity={capacity} favorite={favorites.includes(s.favoriteId ?? s.id)} onToggleFavorite={toggleFavorite} />} />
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
