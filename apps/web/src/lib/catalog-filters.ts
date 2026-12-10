export type CatalogProgress = "untried" | "attempted" | "solved";
export type CatalogTime = "up_to_20" | "21_to_30" | "31_plus";

export type CatalogProgressCard = { durationMin: number; progress: { state: "solved" | "tried"; score: number | null } | null };

export const CATALOG_PROGRESS: { value: CatalogProgress; label: string }[] = [
  { value: "untried", label: "Ещё не пробовал" },
  { value: "attempted", label: "Были попытки без решения" },
  { value: "solved", label: "Решено" },
];

export const CATALOG_TIME: { value: CatalogTime; label: string }[] = [
  { value: "up_to_20", label: "До 20 минут" },
  { value: "21_to_30", label: "21–30 минут" },
  { value: "31_plus", label: "От 31 минуты" },
];

export function catalogProgress(card: CatalogProgressCard): CatalogProgress {
  if (!card.progress) return "untried";
  return card.progress.state === "solved" ? "solved" : "attempted";
}

export function catalogTime(card: CatalogProgressCard): CatalogTime {
  if (card.durationMin <= 20) return "up_to_20";
  if (card.durationMin <= 30) return "21_to_30";
  return "31_plus";
}

export function availableCatalogProgress(cards: CatalogProgressCard[]): CatalogProgress[] {
  return [...new Set(cards.map(catalogProgress))];
}

export function availableCatalogTime(cards: CatalogProgressCard[]): CatalogTime[] {
  return [...new Set(cards.map(catalogTime))];
}

export function shouldShowCatalogFilter(available: readonly string[], selected: string | null): boolean {
  return available.length > 1 || selected !== null;
}

export function parseCatalogProgress(value: string | null | undefined): CatalogProgress | null {
  return CATALOG_PROGRESS.some((option) => option.value === value) ? value as CatalogProgress : null;
}

export function parseCatalogTime(value: string | null | undefined): CatalogTime | null {
  return CATALOG_TIME.some((option) => option.value === value) ? value as CatalogTime : null;
}

export function matchesCatalogFilters(card: CatalogProgressCard, progress: CatalogProgress | null, time: CatalogTime | null): boolean {
  return (!progress || catalogProgress(card) === progress) && (!time || catalogTime(card) === time);
}
