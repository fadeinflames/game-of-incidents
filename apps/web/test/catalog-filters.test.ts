import { describe, expect, it } from "vitest";
import {
  availableCatalogProgress,
  availableCatalogTime,
  catalogProgress,
  catalogTime,
  matchesCatalogFilters,
  parseCatalogProgress,
  parseCatalogTime,
  shouldShowCatalogFilter,
} from "@/lib/catalog-filters";

const card = (durationMin: number, progress: { state: "solved" | "tried"; score: number | null } | null = null) => ({ durationMin, progress });

describe("catalog filters", () => {
  it("maps the card's own progress, so a teaching copy keeps its independent attempt state", () => {
    const regular = card(30, { state: "solved", score: 80 });
    const tutorialCopy = card(30);

    expect(catalogProgress(regular)).toBe("solved");
    expect(catalogProgress(tutorialCopy)).toBe("untried");
    expect(matchesCatalogFilters(tutorialCopy, "untried", null)).toBe(true);
  });

  it("uses non-overlapping time bands around the current 15–35 minute scenarios", () => {
    expect([15, 20, 21, 30, 31, 35].map((n) => catalogTime(card(n)))).toEqual([
      "up_to_20", "up_to_20", "21_to_30", "21_to_30", "31_plus", "31_plus",
    ]);
  });

  it("exposes only useful options and hides progress choices for a new user", () => {
    const twoSameClientCases = [card(30), card(30)];
    expect(availableCatalogProgress(twoSameClientCases)).toEqual(["untried"]);
    expect(availableCatalogTime(twoSameClientCases)).toEqual(["21_to_30"]);
    expect(shouldShowCatalogFilter(availableCatalogProgress(twoSameClientCases), null)).toBe(false);
    expect(shouldShowCatalogFilter(availableCatalogTime(twoSameClientCases), null)).toBe(false);

    const experienced = [card(30, { state: "tried", score: null }), card(30, { state: "solved", score: 100 })];
    expect(availableCatalogProgress(experienced)).toEqual(["attempted", "solved"]);
    expect(shouldShowCatalogFilter(availableCatalogProgress(experienced), null)).toBe(true);
    expect(shouldShowCatalogFilter(["untried"], "solved")).toBe(true); // keep an old shared URL clearable
  });

  it("parses only supported URL values and composes both filters", () => {
    expect(parseCatalogProgress("attempted")).toBe("attempted");
    expect(parseCatalogProgress("unknown")).toBeNull();
    expect(parseCatalogTime("31_plus")).toBe("31_plus");
    expect(parseCatalogTime("31")).toBeNull();
    expect(matchesCatalogFilters(card(35, { state: "tried", score: null }), "attempted", "31_plus")).toBe(true);
    expect(matchesCatalogFilters(card(30, { state: "tried", score: null }), "attempted", "31_plus")).toBe(false);
  });
});
