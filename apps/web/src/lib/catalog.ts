import type { ScenarioCard, ScenarioOption } from "@/components/scenarios-view";

/** Collapse a tutorial slug onto its ordinary incident while preserving per-version route and progress. */
export function groupScenarioVariants(cards: ScenarioCard[]): ScenarioCard[] {
  const grouped = new Map<string, ScenarioCard[]>();
  for (const card of cards) {
    const key = card.slug.endsWith("-tutorial") ? card.slug.slice(0, -"-tutorial".length) : card.slug;
    grouped.set(key, [...(grouped.get(key) ?? []), card]);
  }
  return [...grouped.values()].map((variants) => {
    const ordinary = variants.find((card) => !card.tags.includes("tutorial"));
    const teaching = variants.find((card) => card.tags.includes("tutorial"));
    const primary = ordinary ?? teaching!;
    const options: ScenarioOption[] = variants.map((card) => ({
      id: card.id,
      slug: card.slug,
      title: card.title,
      summary: card.summary,
      tags: card.tags,
      format: (card.tags.includes("tutorial") ? "tutorial" : "regular") as ScenarioOption["format"],
      durationMin: card.durationMin,
      progress: card.progress,
      grafana: Boolean(card.grafana),
    })).sort((a, b) => (a.format === "regular" ? -1 : 1) - (b.format === "regular" ? -1 : 1));
    return { ...primary, tags: [...new Set(variants.flatMap((card) => card.tags).filter((tag) => tag !== "tutorial"))], options, grafana: options.some((option) => option.grafana) };
  });
}
