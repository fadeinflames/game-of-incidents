import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({
  trainingSession: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  scenario: { findMany: vi.fn(), findFirst: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: auth }));
vi.mock("@wom/db", () => ({ prisma: db }));

import { GET as history } from "@/app/api/v1/history/route";
import { GET as me } from "@/app/api/v1/me/route";

afterEach(() => vi.clearAllMocks());

it("returns a versioned 401 from me without a cookie", async () => {
  auth.mockResolvedValue(null);
  const res = await me();
  expect(res.status).toBe(401);
  expect(await res.json()).toMatchObject({ version: 1, error: { code: "unauthorized" } });
});

it("keeps history scoped to the authenticated user and emits the mobile DTO", async () => {
  auth.mockResolvedValue({ id: "user-a", username: "a", role: "USER" });
  db.trainingSession.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
  db.trainingSession.groupBy.mockResolvedValue([{ scenarioId: "scenario-a" }]);
  db.trainingSession.findMany.mockResolvedValue([{
    id: "session-a", status: "FINISHED", createdAt: new Date("2026-12-20T12:00:00Z"), readyAt: null, finishedAt: new Date("2026-12-20T12:05:00Z"),
    hintsUsed: [], checkAttempts: 1, score: 80, scenario: { title: "Scenario", slug: "scenario" }, material: null,
  }]);
  const res = await history(new Request("https://app.test/api/v1/history?outcome=all"));
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body).toMatchObject({ version: 1, data: { progress: { total: 2, solved: 1, solvedWithoutHints: 1 }, page: { nextCursor: null } } });
  expect(body.data.items[0]).toMatchObject({ id: "session-a", status: "FINISHED", scenarioTitle: "Scenario", slug: "scenario" });
  expect(db.trainingSession.findMany.mock.calls[0][0].where.userId).toBe("user-a");
});

it("rejects malformed history cursors before querying rows", async () => {
  auth.mockResolvedValue({ id: "user-a" });
  const res = await history(new Request("https://app.test/api/v1/history?cursor=garbage"));
  expect(res.status).toBe(400);
  expect(db.trainingSession.findMany).not.toHaveBeenCalled();
});
