import { describe, expect, it } from "vitest";
import { decodeHistoryCursor, encodeHistoryCursor, historyPageWhere, historyWhere, type HistoryTitle } from "../src/lib/history-query";

describe("mobile history API contract helpers", () => {
  it("round-trips an opaque page cursor and rejects malformed values", () => {
    const cursor = { createdAt: new Date("2026-12-20T12:34:56.000Z"), id: "session_123" };
    expect(decodeHistoryCursor(encodeHistoryCursor(cursor))).toEqual(cursor);
    expect(decodeHistoryCursor("not-a-cursor")).toBeNull();
    expect(decodeHistoryCursor(`${cursor.createdAt.toISOString()}~../../private`)).toBeNull();
  });

  it("always scopes the filter to the cookie user and applies outcome/search", () => {
    const titles: HistoryTitle[] = [{ scenarioId: "scenario-a", materialId: null, title: "Nginx отдаёт 502" }];
    const where = historyWhere("user-a", "nginx", "solved", titles);
    expect(where.userId).toBe("user-a");
    expect(where.status).toEqual({ in: ["FINISHED"] });
    expect(where.AND).toBeDefined();
  });

  it("uses stable descending cursor pagination", () => {
    const base = historyWhere("user-a", "", "all", []);
    const cursor = { createdAt: new Date("2026-12-20T12:00:00Z"), id: "s-1" };
    expect(historyPageWhere(base, cursor, "next")).toMatchObject({
      userId: "user-a",
      OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
    });
  });
});
