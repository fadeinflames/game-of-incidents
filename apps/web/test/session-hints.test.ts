import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionPage from "@/app/(app)/sessions/[id]/page";

const db = vi.hoisted(() => ({
  pinned: vi.fn(),
  sessionFindFirst: vi.fn(async (): Promise<Record<string, unknown>> => ({ id: "s1", status: "RUNNING" })),
  scenarioFindUnique: vi.fn(async (): Promise<Record<string, unknown>> => ({
    slug: "case", summary: "Бриф", hintsJson: [{ level: 1, text: "Новая редакция", penalty: 30 }],
  })),
  eventsFindMany: vi.fn(async () => [] as unknown[]),
}));
vi.mock("@wom/db", () => ({
  prisma: {
    trainingSession: { findFirst: db.sessionFindFirst },
    scenario: { findUnique: db.scenarioFindUnique },
    sessionEvent: { findMany: db.eventsFindMany },
    $queryRaw: db.pinned,
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user1" }) }));
vi.mock("@/lib/orchestrator", () => ({
  orchestratorPublicUrl: () => "",
  orchestrator: async () => ({ status: 200, body: { id: "s1", status: "RUNNING", scenarioId: "case", hintsUsed: [1] } }),
}));

const page = () => SessionPage({ params: Promise.resolve({ id: "s1" }) });

describe("hints passed to the player", () => {
  beforeEach(() => {
    db.pinned.mockReset().mockResolvedValue([]);
    db.sessionFindFirst.mockReset().mockResolvedValue({ id: "s1", status: "RUNNING" });
    db.scenarioFindUnique.mockReset().mockResolvedValue({ slug: "case", summary: "Бриф", hintsJson: [{ level: 1, text: "Новая редакция", penalty: 30 }] });
    db.eventsFindMany.mockReset().mockResolvedValue([]);
    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("quotes the pinned price and restores only opened text after a scenario update", async () => {
    db.pinned.mockResolvedValue([{ hints: [
      { level: 1, text: "Исходный текст", penalty: 0 },
      { level: 2, text: "Ещё не открыто", penalty: 5 },
    ] }]);
    const { props } = await page();
    expect(props.scenario.hints).toEqual([{ level: 1, penalty: 0 }, { level: 2, penalty: 5 }]);
    expect(props.openedHints).toEqual({ 1: "Исходный текст" });
    expect(JSON.stringify(props)).not.toContain("Ещё не открыто");
  });

  it("respects an empty snapshot and falls back to the published hints for an older session", async () => {
    db.pinned.mockResolvedValueOnce([{ hints: [] }]).mockResolvedValueOnce([]);
    expect((await page()).props.scenario.hints).toEqual([]);
    expect((await page()).props.openedHints).toEqual({ 1: "Новая редакция" });
  });

  it("loads only allowlisted finished-session events and passes a safe timeline projection", async () => {
    const readyAt = new Date("2026-12-10T10:00:00.000Z");
    const finishedAt = new Date("2026-12-10T10:08:00.000Z");
    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "other, case");
    db.sessionFindFirst.mockResolvedValue({
      id: "s1", scenarioId: "scenario1", status: "FINISHED", createdAt: readyAt, readyAt,
      expiresAt: finishedAt, finishedAt, startupMs: 1_000, startupPhase: null, checkAttempts: 1,
      hintsUsed: [2], score: 90, result: null, lastError: null,
    });
    db.eventsFindMany.mockResolvedValue([
      { kind: "status", payload: { to: "RUNNING", reason: "private detail" }, createdAt: readyAt },
      { kind: "hint", payload: { level: 2, penalty: 50, answer: "private answer" }, createdAt: new Date(readyAt.getTime() + 30_000) },
      { kind: "check", payload: { passed: false, detail: "stack trace secret" }, createdAt: new Date(readyAt.getTime() + 60_000) },
      { kind: "incident", payload: { state: "firing", title: "API latency", token: "sensitive" }, createdAt: new Date(readyAt.getTime() + 90_000) },
      { kind: "incident", payload: { state: "resolved", title: "https://private.internal/path" }, createdAt: new Date(readyAt.getTime() + 120_000) },
    ]);

    const { props } = await page();
    expect(db.sessionFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "s1", userId: "user1" } }));
    expect(db.eventsFindMany).toHaveBeenCalledWith({
      where: { sessionId: "s1", kind: { in: ["status", "hint", "check", "incident"] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: { kind: true, payload: true, createdAt: true },
    });
    expect(props.timeline).toEqual([
      { kind: "ready", offsetSeconds: 0, label: "Стенд готов" },
      { kind: "hint", offsetSeconds: 30, label: "Открыта подсказка 2" },
      { kind: "check", offsetSeconds: 60, label: "Проверка не пройдена" },
      { kind: "incident", offsetSeconds: 90, label: "Сработал алерт: API latency" },
      { kind: "incident", offsetSeconds: 120, label: "Алерт закрыт" },
      { kind: "finished", offsetSeconds: 480, label: "Сессия завершена" },
    ]);
    expect(JSON.stringify(props)).not.toMatch(/private detail|private answer|stack trace|sensitive|private\.internal/);
  });

  it("omits all events while active and excludes alerts outside the server allowlist", async () => {
    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "case");
    await page();
    expect(db.eventsFindMany).not.toHaveBeenCalled();

    db.sessionFindFirst.mockResolvedValue({
      id: "s1", scenarioId: "scenario1", status: "FINISHED", createdAt: new Date(), readyAt: new Date(),
      expiresAt: null, finishedAt: new Date(), startupMs: null, startupPhase: null, checkAttempts: 0,
      hintsUsed: [], score: null, result: null, lastError: null,
    });
    db.scenarioFindUnique.mockResolvedValue({ slug: "not-allowed", summary: "Бриф", hintsJson: [] });
    const { props } = await page();
    expect(db.eventsFindMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: { sessionId: "s1", kind: { in: ["status", "hint", "check"] } },
    }));
    expect(props.timeline).toEqual([expect.objectContaining({ kind: "finished" })]);
    expect(props.scenario.legacyMaterials).toBe(true);
  });

  it("uses archived materials without revealing sources, unopened hints or solutions early", async () => {
    const material = {
      title: "Исходное задание", summary: "Первое условие", debriefMd: "Исходный разбор",
      sourcesJson: [{ title: "Первый источник", url: "https://example.org/report" }],
      hintsJson: [{ level: 1, text: "Старая подсказка", penalty: 5 }, { level: 2, text: "Скрытый текст", penalty: 10 }],
    };
    db.sessionFindFirst.mockResolvedValue({ id: "s1", status: "RUNNING", material });
    const active = (await page()).props;
    expect(active.scenario.title).toBe(material.title);
    expect(JSON.stringify(active)).not.toMatch(/Первый источник|Исходный разбор|Скрытый текст/);
    expect(db.pinned).not.toHaveBeenCalled();
    db.sessionFindFirst.mockResolvedValue({
      id: "s1", scenarioId: "scenario1", status: "FINISHED", createdAt: new Date(), finishedAt: new Date(),
      hintsUsed: [1], material,
    });
    const ended = (await page()).props;
    expect(ended.scenario.legacyMaterials).toBe(false);
    expect(ended.openedHints).toEqual({ 1: "Старая подсказка" });
    expect(JSON.stringify(ended.debrief)).toContain("Исходный разбор");
    expect(ended.sources).toEqual(material.sourcesJson);
    expect(JSON.stringify(ended)).not.toContain("Скрытый текст");
  });
});
