import { beforeEach, describe, expect, it, vi } from "vitest";
import SessionPage from "@/app/(app)/sessions/[id]/page";

const pinned = vi.hoisted(() => vi.fn());
vi.mock("@wom/db", () => ({
  prisma: {
    trainingSession: { findFirst: async () => ({ id: "s1", status: "RUNNING" }) },
    scenario: { findUnique: async () => ({
      slug: "case", summary: "Бриф", hintsJson: [{ level: 1, text: "Новая редакция", penalty: 30 }],
    }) },
    $queryRaw: pinned,
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user1" }) }));
vi.mock("@/lib/orchestrator", () => ({
  orchestratorPublicUrl: () => "",
  orchestrator: async () => ({ status: 200, body: { id: "s1", status: "RUNNING", scenarioId: "case", hintsUsed: [1] } }),
}));

const page = () => SessionPage({ params: Promise.resolve({ id: "s1" }) });

describe("hints passed to the player", () => {
  beforeEach(() => pinned.mockReset());

  it("quotes the pinned price and restores only opened text after a scenario update", async () => {
    pinned.mockResolvedValue([{ hints: [
      { level: 1, text: "Исходный текст", penalty: 0 },
      { level: 2, text: "Ещё не открыто", penalty: 5 },
    ] }]);
    const { props } = await page();
    expect(props.scenario.hints).toEqual([{ level: 1, penalty: 0 }, { level: 2, penalty: 5 }]);
    expect(props.openedHints).toEqual({ 1: "Исходный текст" });
    expect(JSON.stringify(props)).not.toContain("Ещё не открыто");
  });

  it("respects an empty snapshot and falls back to the published hints for an older session", async () => {
    pinned.mockResolvedValueOnce([{ hints: [] }]).mockResolvedValueOnce([]);
    expect((await page()).props.scenario.hints).toEqual([]);
    expect((await page()).props.openedHints).toEqual({ 1: "Новая редакция" });
  });
});
