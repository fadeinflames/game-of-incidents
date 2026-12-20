"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { DIFFICULTY } from "@/lib/labels";
import { ProgressBadge } from "./progress-badge";
import type { CatalogCapacity, ScenarioCard } from "./scenarios-view";
import { scenarioCover } from "./scenario-cover";
import { safeCatalogReturnTo } from "@/lib/catalog-filters";
import styles from "./scenarios.module.css";

export const KIND: Record<ScenarioCard["kind"], string> = { container: "Linux‑хост", kubernetes: "Kubernetes" };

function cardStep(track: HTMLUListElement) {
  const [first, second] = track.children;
  return second ? second.getBoundingClientRect().left - first.getBoundingClientRect().left : track.clientWidth;
}

export function ScenarioCarousel({ level, note, items, capacity, favorites = [], onToggleFavorite }: { level: ScenarioCard["difficulty"] | "SEARCH"; note: string; items: ScenarioCard[]; capacity?: CatalogCapacity | null; favorites?: string[]; onToggleFavorite?: (id: string) => void }) {
  const heading = level === "SEARCH" ? "Результаты поиска" : DIFFICULTY[level];
  const trackRef = useRef<HTMLUListElement>(null);
  const [view, setView] = useState({ first: 1, last: items.length, prev: false, next: false });
  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track || !track.clientWidth) return;
    const step = cardStep(track);
    if (step <= 0) return;
    const count = Math.max(1, Math.min(items.length, Math.round(track.clientWidth / step)));
    const first = Math.max(0, Math.min(items.length - count, Math.round(track.scrollLeft / step)));
    const next = { first: first + 1, last: first + count, prev: track.scrollLeft > 1, next: track.scrollWidth - track.clientWidth - track.scrollLeft > 1 };
    setView((old) => old.first === next.first && old.last === next.last && old.prev === next.prev && old.next === next.next ? old : next);
  }, [items.length]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const selected = window.history.state?.womCatalogCard;
    const index = Array.from(track.children).findIndex((item) => selected && item.getAttribute("data-slug") === selected);
    if (index >= 0) track.scrollTo({ left: index * cardStep(track), behavior: "instant" });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [measure]);

  function scroll(direction: "prev" | "next" | "first" | "last") {
    const track = trackRef.current;
    if (!track) return;
    const step = cardStep(track);
    const index = Math.round(track.scrollLeft / step) + (direction === "prev" ? -1 : 1);
    const left = direction === "first" ? 0 : direction === "last" ? track.scrollWidth : index * step;
    track.scrollTo({ left });
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const keys = { ArrowLeft: "prev", ArrowRight: "next", Home: "first", End: "last" } as const;
    const direction = keys[event.key as keyof typeof keys];
    if (direction) {
      event.preventDefault();
      scroll(direction);
    }
  }

  const overflow = view.prev || view.next;
  const trackId = `carousel-${level}`;
  return (
    <section className={styles.row} aria-labelledby={`level-${level}`} data-testid={`level-${level}`}>
      <div className={styles.rowHeader}>
        <div className={styles.rowTitle}>
          <h2 id={`level-${level}`}>{heading}</h2>
          <p>{note}</p>
        </div>
        <div className={styles.controls}>
          <span className={styles.position} data-testid={`carousel-position-${level}`} aria-live="polite" aria-atomic="true">
            {overflow ? `${view.first}${view.last > view.first ? `–${view.last}` : ""} из ${items.length}` : `Всего ${items.length}`}
          </span>
          {overflow && (["prev", "next"] as const).map((direction) => (
            <button key={direction} type="button" className={styles.arrow} aria-controls={trackId}
              aria-label={`${direction === "prev" ? "Предыдущая" : "Следующая"} карточка, ${heading}`}
              aria-disabled={!view[direction]} data-testid={`carousel-${direction}-${level}`}
              onClick={() => { if (view[direction]) scroll(direction); }}>
              <span aria-hidden="true">{direction === "prev" ? "←" : "→"}</span>
            </button>
          ))}
        </div>
      </div>
      <ul role="list" aria-label={level === "SEARCH" ? heading : `Сценарии ${heading}`} className={styles.rail} ref={trackRef} id={trackId}
        data-testid={trackId} tabIndex={overflow ? 0 : undefined} onScroll={measure} onKeyDown={onKeyDown}>
        {items.map((s) => <li key={s.id} data-slug={s.slug}><ScenarioTile s={s} inRow={level !== "SEARCH"} capacity={capacity} favorite={favorites.includes(s.favoriteId ?? s.id)} onToggleFavorite={onToggleFavorite} /></li>)}
      </ul>
    </section>
  );
}

export function ScenarioTile({ s, inRow = false, capacity, favorite = false, onToggleFavorite }: { s: ScenarioCard; inRow?: boolean; capacity?: CatalogCapacity | null; favorite?: boolean; onToggleFavorite?: (id: string) => void }) {
  const params = useSearchParams();
  const returnTo = safeCatalogReturnTo(params ? `/scenarios?${params.toString()}` : null);
  const hrefFor = (slug: string) => {
    const href = `/scenarios/${slug}`;
    return returnTo ? `${href}?returnTo=${encodeURIComponent(returnTo)}` : href;
  };
  const options = s.options ?? [{ id: s.id, slug: s.slug, title: s.title, summary: s.summary, tags: s.tags, format: s.tags.includes("tutorial") ? "tutorial" as const : "regular" as const, durationMin: s.durationMin, progress: s.progress, grafana: Boolean(s.grafana) }];
  return (
    <article className={`${styles.card} ${scenarioCover(s.tags, s.kind)}`} data-testid={`scenario-${s.slug}`}>
      <div className={styles.cover} aria-hidden="true" />
      {onToggleFavorite && <button type="button" className="btn absolute right-3 top-3 z-10" aria-label={`${favorite ? "Убрать из" : "Добавить в"} избранное: ${s.title}`} aria-pressed={favorite} onClick={() => onToggleFavorite(s.favoriteId ?? s.id)}>{favorite ? "★" : "☆"}</button>}
      <p className="scenario-meta">
        <span>{KIND[s.kind]}</span><span aria-hidden="true">·</span>
        <span><span aria-hidden="true">≈</span><span className="sr-only">На решение около </span>{s.durationMin} мин</span>
        {!inRow && <><span aria-hidden="true">·</span><span>{DIFFICULTY[s.difficulty]}</span></>}
      </p>
      <h3>
        <Link href={hrefFor(s.slug)} className={styles.details} data-testid="scenario-details" onNavigate={inRow ? () => {
          window.history.replaceState({ ...window.history.state, womCatalogCard: s.slug }, "");
        } : undefined}>{s.title}</Link>
      </h3>
      <p className={styles.summary}>{s.summary}</p>
      {s.origin === "postmortem" && (
        <p className={styles.source} data-testid="based-on">
          По мотивам инцидента{s.basedOn.length > 0 && `: ${s.basedOn.join("; ")}`}
        </p>
      )}
      {s.startupSec != null && s.startupSec >= 90 && <p className={styles.source}>Подъём стенда ~{Math.round(s.startupSec / 60)} мин</p>}
      <nav className={styles.variants} aria-label={`Варианты сценария «${s.title}»`}>
        {options.map((option) => <Link key={option.slug} href={hrefFor(option.slug)} className={styles.variant} data-testid={`scenario-option-${option.slug}`}>
          {option.format === "tutorial" ? "Учебная версия" : "Обычная версия"}
          {option.progress ? <ProgressBadge progress={option.progress} /> : <span className={styles.untried}>Не пробовал</span>}
        </Link>)}
      </nav>
      {options.some((option) => option.grafana) && capacity?.grafana && <p className={styles.source} data-testid={`grafana-capacity-${s.slug}`}>
        {capacity.all.active >= capacity.all.max || (s.kind === "kubernetes" && capacity.kubernetes.active >= capacity.kubernetes.max) || (capacity.grafana.max !== null && capacity.grafana.active >= capacity.grafana.max)
          ? "Слоты стенда с Grafana сейчас заняты. Обнови каталог перед запуском."
          : capacity.grafana.max === null ? "Grafana доступна" : `Grafana доступна · свободно ${capacity.grafana.max - capacity.grafana.active}`}
      </p>}
      <div className={styles.tags}>
        {[...new Set(s.tags)].filter((t) => t !== "tutorial").map((t) => <span key={t}>#{t}</span>)}
      </div>
    </article>
  );
}
