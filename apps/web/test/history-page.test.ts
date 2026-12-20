import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HistoryPage from "@/app/(app)/history/page";
import { parseHistoryParams } from "@/lib/history-query";

const db = vi.hoisted(() => ({
  count: vi.fn(),
  groupBy: vi.fn(),
  titles: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@wom/db", () => ({ prisma: { trainingSession: db, $queryRaw: db.titles } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user-1" }) }));

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: "s-1",
    status: "RUNNING",
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
    readyAt: new Date("2026-12-01T10:01:00.000Z"),
    finishedAt: null,
    hintsUsed: [],
    checkAttempts: 2,
    score: null,
    scenario: { title: "Проверка кэша", slug: "cache-check", isPublished: true },
    ...overrides,
  };
}

async function render(params: Record<string, string | string[] | undefined> = {}) {
  return renderToStaticMarkup(await HistoryPage({ searchParams: Promise.resolve(params) }));
}

describe("training history page", () => {
  beforeEach(() => {
    db.count.mockReset().mockResolvedValue(0);
    db.groupBy.mockReset().mockResolvedValue([]);
    db.titles.mockReset().mockResolvedValue([
      { scenarioId: "a", materialId: "v1", title: "Nginx отдаёт 502" },
      { scenarioId: "a", materialId: null, title: "Cache" },
    ]);
    db.findMany.mockReset().mockResolvedValue([]);
  });

  it("shows all-time personal progress and an empty first-run state", async () => {
    db.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.hintsUsed) return 9;
      if (where.status) return 8;
      return 12;
    });
    db.groupBy.mockResolvedValue([{ scenarioId: "one" }, { scenarioId: "two" }, { scenarioId: "three" }]);

    const html = await render();
    expect(html).toContain("История тренировок");
    expect(html).toMatch(/Всего тренировок <strong[^>]*>12<\/strong>/);
    expect(html).toMatch(/Решено сценариев <strong[^>]*>3<\/strong>/);
    expect(html).toMatch(/Побед без подсказок <strong[^>]*>9<\/strong>/);
    expect(html).toContain("Ты пока не запускал сценарии.");
    expect(db.count.mock.calls.map(([arg]) => arg.where)).toEqual([
      { userId: "user-1" },
      { userId: "user-1", status: "FINISHED", hintsUsed: { isEmpty: true } },
      { userId: "user-1" },
    ]);
  });

  it("applies case-insensitive title and outcome filters before pagination and selects no runtime secrets", async () => {
    db.count.mockResolvedValue(2);
    db.findMany.mockResolvedValue([session()]);
    const html = await render({ q: "  CACHE  ", outcome: "active" });

    expect(html).toContain('value="CACHE"');
    expect(html).toContain('value="active" selected');
    expect(html).toContain('data-testid="history-reset"');
    const query = db.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({
      userId: "user-1",
      AND: [{ OR: [{ materialId: { in: [] } }, { materialId: null, scenarioId: { in: ["a"] } }] }],
      status: { in: ["REQUESTED", "PROVISIONING", "READY", "RUNNING", "CHECKING"] },
    });
    expect(query.take).toBe(31);
    expect(query.select).not.toHaveProperty("runtimeHandle");
    expect(query.select).not.toHaveProperty("clientIp");
    expect(query.select).toMatchObject({ scenario: { select: { title: true, slug: true, isPublished: true } } });
    expect(db.count.mock.calls[2][0].where).not.toHaveProperty("OR");
  });

  it("matches words in the archived title, folds ё and keeps wildcard characters literal", async () => {
    db.count.mockResolvedValue(1);
    db.findMany.mockResolvedValue([session({ material: { title: "Nginx отдаёт 502" } })]);
    const html = await render({ q: "502 ОТДАЕТ nginx" });
    expect(html).toContain("Nginx отдаёт 502");
    expect(html).not.toContain("Проверка кэша");
    expect(db.titles.mock.calls[0][1]).toBe("user-1");
    expect(db.findMany.mock.calls[0][0].where.AND[0].OR).toEqual([
      { materialId: { in: ["v1"] } }, { materialId: null, scenarioId: { in: [] } },
    ]);
    for (const q of ["%", "_", "\\"]) {
      await render({ q });
      expect(db.findMany.mock.calls.at(-1)![0].where.AND[0].OR).toEqual([
        { materialId: { in: [] } }, { materialId: null, scenarioId: { in: [] } },
      ]);
    }
  });

  it("shows explicit continue, results, and retry actions only where applicable", async () => {
    db.count.mockResolvedValue(4);
    db.findMany.mockResolvedValue([
      session({ id: "running", status: "RUNNING" }),
      session({ id: "solved", status: "FINISHED", finishedAt: new Date("2026-12-01T10:20:00.000Z"), score: 100 }),
      session({ id: "stopped", status: "KILLED", finishedAt: new Date("2026-12-01T10:10:00.000Z") }),
      session({ id: "hidden", status: "FAILED", scenario: { title: "Скрытый", slug: "hidden-case", isPublished: false } }),
    ]);

    const html = await render();
    expect(html).toContain('data-testid="history-continue" href="/sessions/running">Продолжить');
    expect(html).toContain('data-testid="history-results" href="/sessions/solved">Разбор');
    expect(html).toContain('data-testid="history-results" href="/sessions/stopped">Итоги');
    expect(html).toContain('data-testid="history-retry" href="/scenarios/cache-check">Повторить');
    expect(html).not.toContain('href="/scenarios/hidden-case"');
    expect(html).toContain("остановлена");
  });

  it("preserves filters in stable next and previous cursor links", async () => {
    const records = Array.from({ length: 31 }, (_, i) => session({
      id: `s${String(i).padStart(2, "0")}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0, i)),
    }));
    db.count.mockResolvedValue(90);
    db.findMany.mockResolvedValue(records);
    const nextHtml = await render({ q: "nginx", outcome: "solved" });
    expect(db.findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(nextHtml).toContain('data-testid="show-more"');
    expect(nextHtml).toContain("q=nginx&amp;outcome=solved&amp;cursor=");

    const anchor = `${records[20].createdAt.toISOString()}~${records[20].id}`;
    db.findMany.mockResolvedValue(records);
    const prevHtml = await render({ q: "nginx", outcome: "solved", cursor: anchor, direction: "prev" });
    expect(db.findMany.mock.calls[1][0].orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
    expect(db.findMany.mock.calls[1][0].where).toHaveProperty("OR");
    expect(prevHtml).toContain('data-testid="history-previous"');
    expect(prevHtml).toContain("outcome=solved&amp;cursor=");
    expect(prevHtml).toContain('data-testid="show-more"');
  });

  it("offers a reset for an empty filtered result and rejects invalid filter values", async () => {
    db.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => where.userId === "user-1" && !where.AND && !where.status ? 5 : 0);
    const html = await render({ q: "no such scenario", outcome: "unknown", cursor: "bad" });
    expect(html).toContain('data-testid="history-empty-filtered"');
    expect(html).toContain("По этим условиям тренировок нет.");
    expect(html).toContain('data-testid="history-reset-empty"');
    expect(html).toContain('value="all" selected');
    expect(db.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      AND: [{ OR: [{ materialId: { in: [] } }, { materialId: null, scenarioId: { in: [] } }] }],
    });
  });

  it("returns to the first filtered page when a valid cursor has gone stale", async () => {
    db.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.hintsUsed) return 2;
      if (where.AND) return 4;
      return 12;
    });
    db.findMany.mockResolvedValue([]);
    const cursor = `${new Date("2026-12-01T10:00:00.000Z").toISOString()}~s-old`;

    const html = await render({ q: "nginx", outcome: "solved", cursor, direction: "next" });
    expect(html).toContain('data-testid="history-stale-cursor"');
    expect(html).toContain('data-testid="history-first-page" href="/history?q=nginx&amp;outcome=solved">К первой странице');
    expect(html).not.toContain('data-testid="history-empty-filtered"');
    expect(db.count.mock.calls[2][0].where).not.toHaveProperty("OR");
  });

  it("normalizes previous direction when the cursor is missing or invalid", async () => {
    expect(parseHistoryParams({ direction: "prev" })).toMatchObject({ cursor: null, direction: "next" });
    expect(parseHistoryParams({ cursor: "bad", direction: "prev" })).toMatchObject({ cursor: null, direction: "next" });
    expect(parseHistoryParams({ cursor: "2026-12-01T10:00:00.000Z~s1", direction: "prev" }).direction).toBe("prev");

    db.count.mockResolvedValue(1);
    db.findMany.mockResolvedValue([session()]);
    await render({ cursor: "invalid", direction: "prev" });
    expect(db.findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(db.findMany.mock.calls[0][0].where).not.toHaveProperty("OR");
  });
});
