export type CatalogProgress = "untried" | "attempted" | "solved";
export type CatalogTime = "up_to_20" | "21_to_30" | "31_plus";

export type CatalogProgressCard = { durationMin: number; progress: { state: "solved" | "tried"; score: number | null } | null };

/** Search only text already shown on a catalogue card. Never pass briefing, hint, or grading fields here. */
export function normalizeCatalogText(text: string): string {
  return text.toLocaleLowerCase("ru")
    .replaceAll("ё", "е")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const SYNONYMS: Record<string, readonly string[]> = {
  grafana: ["графана"], графана: ["grafana"],
  kubernetes: ["k8s", "кубер", "кубернетес", "кубернетис"], k8s: ["kubernetes", "кубер", "кубернетес"],
  кубер: ["kubernetes", "k8s"], кубернетес: ["kubernetes"], кубернетис: ["kubernetes"],
  диск: ["диска", "диске", "диски", "disk", "disk-full"], disk: ["диск", "диска", "диске", "disk-full"],
  диска: ["диск", "disk"], диске: ["диск", "disk"], диски: ["диск", "disk"],
  бэкап: ["бекап", "backup", "резервная копия"], бекап: ["бэкап", "backup", "резервная копия"], backup: ["бэкап", "бекап", "резервная копия"],
  junior: ["джуниор", "младший", "начальный"], джуниор: ["junior", "младший", "начальный"],
  учебный: ["учебные", "обучение", "tutorial", "tutorials"], учебные: ["учебный", "обучение", "tutorial"],
  постмортем: ["postmortem", "разбор инцидента"], postmortem: ["постмортем", "разбор инцидента"],
  платежи: ["платеж", "оплата", "платежи"], платеж: ["платежи", "оплата"], оплата: ["платежи", "платеж"],
  nginx: ["нгинкс", "энджинкс"], нгинкс: ["nginx"], энджинкс: ["nginx"], ngnix: ["nginx"],
  pg: ["postgresql", "postgres"], постгрес: ["postgresql", "postgres"],
  ssl: ["tls"], днс: ["dns"], метрики: ["metrics", "prometheus"],
  docker: ["linux хост"], место: ["места"],
};

export function catalogSearchTerms(query: string): string[] {
  const terms = normalizeCatalogText(query).split(" ").filter(Boolean);
  return [...new Set(terms.flatMap((term) => [term, ...(Object.hasOwn(SYNONYMS, term) ? SYNONYMS[term]! : [])].map(normalizeCatalogText)))];
}

/** Weighted exact/prefix/field matching. Lower score is better; all query words must match. */
export function catalogSearchScore(query: string, fields: { title: string; slug: string; labels: string; details: string; capabilities?: string }): number | null {
  const normalizedQuery = normalizeCatalogText(query);
  if (!normalizedQuery) return 0;
  const words = [...new Set(normalizedQuery.split(" "))];
  const title = normalizeCatalogText(fields.title);
  const slug = normalizeCatalogText(fields.slug);
  const labels = normalizeCatalogText(fields.labels);
  const details = normalizeCatalogText(fields.details);
  const capabilities = normalizeCatalogText(fields.capabilities ?? "");
  const allText = [title, slug, labels, details].join(" ");
  const hasWord = (text: string, word: string) => ` ${text} `.includes(` ${word} `);
  if (title === normalizedQuery) return -2;
  if (slug === normalizedQuery) return -1;
  let score = 0;
  for (const word of words) {
    const candidates = catalogSearchTerms(word);
    const rank = candidates.reduce<number | null>((best, candidate) => {
      const current = hasWord(capabilities, candidate) ? 0
        : hasWord(title, candidate) ? 3
        : hasWord(labels, candidate) ? 4
        : hasWord(details, candidate) ? 5
        : candidate.length >= 4 && allText.includes(candidate) ? 6 : null;
      return current === null ? best : best === null ? current : Math.min(best, current);
    }, null);
    if (rank === null) return null;
    score += rank;
  }
  return score;
}

const RETURN_KEYS: Record<string, ReadonlySet<string>> = {
  available: new Set(["1"]),
  origin: new Set(["authored", "postmortem"]), level: new Set(["JUNIOR", "MIDDLE", "SENIOR"]),
  kind: new Set(["container", "kubernetes"]), format: new Set(["regular", "tutorial"]),
  progress: new Set(["untried", "attempted", "solved"]), time: new Set(["up_to_20", "21_to_30", "31_plus"]), grafana: new Set(["1"]),
};

/** Keep only known catalogue filters when a briefing links back to a result set. */
export function safeCatalogReturnTo(value: string | null | undefined): string | null {
  if (!value || value.length > 2000) return null;
  try {
    const url = new URL(value, "https://catalog.invalid");
    if (url.origin !== "https://catalog.invalid" || url.pathname !== "/scenarios") return null;
    const clean = new URLSearchParams();
    const q = url.searchParams.get("q");
    if (q && q.length <= 160) clean.set("q", q);
    if (url.searchParams.get("mode") === "random") clean.set("mode", "random");
    for (const [key, values] of Object.entries(RETURN_KEYS)) {
      for (const value of [...new Set(url.searchParams.getAll(key))]) if (values.has(value)) clean.append(key, value);
    }
    const suffix = clean.toString();
    return suffix ? `/scenarios?${suffix}` : null;
  } catch { return null; }
}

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
