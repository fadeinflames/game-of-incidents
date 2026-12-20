import { describe, expect, it } from "vitest";
import { catalogSearchScore, normalizeCatalogText, safeCatalogReturnTo } from "@/lib/catalog-filters";
import { groupScenarioVariants } from "@/lib/catalog";
import type { ScenarioCard } from "@/components/scenarios-view";

const card = (over: Partial<ScenarioCard>): ScenarioCard => ({
  id: "regular-id", slug: "nginx-502", title: "Nginx отдаёт 502", summary: "Сайт не открывается",
  type: "Linux-хост", difficulty: "JUNIOR", durationMin: 20, tags: ["nginx"], kind: "container",
  origin: "postmortem", basedOn: ["Example, 2024"], startupSec: null, progress: null, ...over,
});

describe("catalogue search", () => {
  it("normalizes ё and common dash characters before matching", () => {
    expect(normalizeCatalogText("Linux‑хост, отдаёт 502")).toBe("linux хост отдает 502");
    expect(catalogSearchScore("linux-хост", { title: "", slug: "", labels: "Linux‑хост", details: "" })).not.toBeNull();
  });

  it.each([["графана", "Grafana доступна"], ["k8s", "Kubernetes"], ["кубернетес", "Kubernetes"], ["диска", "Диск заполнен"], ["бекап", "Резервная копия"], ["оплата", "Платежи"], ["junior", "Junior"], ["учебные", "Учебный"], ["постмортем", "postmortem"]])(
    "matches the %s spelling to %s", (query, label) => {
      expect(catalogSearchScore(query, { title: "", slug: "", labels: label, details: "" })).not.toBeNull();
    },
  );

  it.each([["днс", "DNS"], ["ssl", "TLS"], ["метрики", "metrics"], ["pg", "PostgreSQL"],
    ["энджинкс", "nginx"], ["ngnix", "nginx"], ["docker", "Linux‑хост"], ["место на диске", "Нет места на пустом диске"]])(
    "understands common technical shorthand %s", (query, label) => {
      expect(catalogSearchScore(query, { title: label, slug: "", labels: "", details: "" })).not.toBeNull();
    },
  );

  it("ranks Grafana capability ahead of a company name and exact titles ahead of summary mentions", () => {
    const available = catalogSearchScore("grafana", { title: "Quiet pager", slug: "quiet-pager", labels: "", details: "", capabilities: "Grafana" });
    const company = catalogSearchScore("grafana", { title: "Meet Grafana Labs", slug: "meet-grafana", labels: "", details: "" });
    const exact = catalogSearchScore("Nginx отдаёт 502", { title: "Nginx отдаёт 502", slug: "different", labels: "", details: "" });
    const mention = catalogSearchScore("Nginx отдаёт 502", { title: "Другой инцидент", slug: "different", labels: "", details: "Nginx отдаёт 502" });
    expect(available).toBeLessThan(company!);
    expect(exact).toBeLessThan(mention!);
    expect(catalogSearchScore("разный запрос", { title: "Nginx", slug: "nginx", labels: "", details: "502" })).toBeNull();
    expect(catalogSearchScore("ng", { title: "Nginx", slug: "nginx", labels: "", details: "" })).toBeNull();
    expect(catalogSearchScore("а", { title: "Grafana incident", slug: "grafana", labels: "", details: "", capabilities: "Grafana" })).toBeNull();
    expect(catalogSearchScore("constructor", { title: "Constructor incident", slug: "constructor-incident", labels: "", details: "" })).not.toBeNull();
  });

  it("keeps ordinary and tutorial choices on one card, each with its own progress and direct slug", () => {
    const grouped = groupScenarioVariants([
      card({}), card({ id: "tutorial-id", slug: "nginx-502-tutorial", tags: ["nginx", "tutorial"], progress: { state: "solved", score: 90 } }),
      card({ id: "other", slug: "disk-full", title: "Диск заполнен" }),
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({ slug: "nginx-502", options: [
      { slug: "nginx-502", title: "Nginx отдаёт 502", format: "regular", progress: null },
      { slug: "nginx-502-tutorial", title: "Nginx отдаёт 502", format: "tutorial", progress: { state: "solved", score: 90 } },
    ] });
  });

  it("only returns same-origin catalogue paths and recognized filters", () => {
    expect(safeCatalogReturnTo("/scenarios?q=k8s&format=tutorial&level=JUNIOR&grafana=1&admin=1")).toBe("/scenarios?q=k8s&level=JUNIOR&format=tutorial&grafana=1");
    expect(safeCatalogReturnTo("https://evil.example/scenarios?q=private")).toBeNull();
    expect(safeCatalogReturnTo("/scenarios/%2f..%2fadmin?q=private")).toBeNull();
  });
});
