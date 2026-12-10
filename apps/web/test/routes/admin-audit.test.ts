import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

const auth = vi.hoisted(() => ({ getCurrentUser: vi.fn(), requireUser: vi.fn() }));
const orch = vi.hoisted(() => ({ orchestrator: vi.fn() }));
const db = vi.hoisted(() => ({
  prisma: {
    scenario: { findUnique: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    scenarioSubmission: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
  SubmissionStatus: { UPLOADED: "UPLOADED", TESTING: "TESTING", PASSED: "PASSED", FAILED: "FAILED", APPROVED: "APPROVED", REJECTED: "REJECTED" },
}));
vi.mock("@/lib/auth", () => auth);
vi.mock("@/lib/orchestrator", () => ({ ORCH_TIMEOUT: {}, orchestrator: orch.orchestrator }));
vi.mock("@wom/db", () => db);
vi.mock("@wom/db/import", () => ({ upsertImportRecord: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { POST as scenarioAction } from "@/app/api/admin/scenarios/[id]/[action]/route";
import { POST as submissionAction } from "@/app/api/admin/submissions/[id]/[action]/route";
import { jsonRequest } from "./helpers";

const ctx = (params: { id: string; action: string }) => ({ params: Promise.resolve(params) });
const trail = (spy: MockInstance<typeof console.log>) =>
  spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("admin_action")).map((l) => JSON.parse(l) as Record<string, string>);

let log: MockInstance<typeof console.log>;
beforeEach(() => {
  vi.clearAllMocks();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  auth.getCurrentUser.mockResolvedValue({ id: "admin1", username: "root", email: null, role: "admin" });
});

describe("admin trail: scenarios and moderation", () => {
  it("records publish and unpublish of a scenario", async () => {
    db.prisma.scenario.findUnique.mockResolvedValue({ id: "sc1", slug: "disk-full" });
    db.prisma.scenario.updateMany.mockResolvedValue({ count: 2 });
    await scenarioAction(jsonRequest("/x", {}), ctx({ id: "sc1", action: "publish" }));
    await scenarioAction(jsonRequest("/x", {}), ctx({ id: "sc1", action: "unpublish" }));
    expect(trail(log).map((l) => [l.actor, l.action, l.target])).toEqual([
      ["admin1", "publish", "scenario:sc1"],
      ["admin1", "unpublish", "scenario:sc1"],
    ]);
  });

  it("records a rejection with the submission id but not the moderator note", async () => {
    db.prisma.scenarioSubmission.findUnique.mockResolvedValue({ id: "sub1", slug: "x", status: "FAILED", authorId: "a1" });
    db.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db.prisma));
    db.prisma.scenarioSubmission.updateMany.mockResolvedValue({ count: 1 });
    const res = await submissionAction(jsonRequest("/x", { note: "confidential-note" }), ctx({ id: "sub1", action: "reject" }));
    expect(res.status).toBe(200);
    expect(trail(log)).toEqual([expect.objectContaining({ actor: "admin1", action: "reject", target: "submission:sub1" })]);
    expect(log.mock.calls.map((c) => String(c[0])).join("")).not.toContain("confidential-note");
  });

  it("reports a concurrent decision without unpublishing a scenario or logging a rejection", async () => {
    const updatedAt = new Date();
    db.prisma.scenarioSubmission.findUnique.mockResolvedValue({ id: "sub1", slug: "x", status: "PASSED", authorId: "a1", updatedAt });
    db.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db.prisma));
    db.prisma.scenarioSubmission.updateMany.mockResolvedValue({ count: 0 });
    const res = await submissionAction(jsonRequest("/x", { note: "fix" }), ctx({ id: "sub1", action: "reject" }));
    expect(res.status).toBe(409);
    expect(db.prisma.scenarioSubmission.updateMany.mock.calls[0][0].where).toEqual({ id: "sub1", status: "PASSED", updatedAt });
    expect(db.prisma.scenario.updateMany).not.toHaveBeenCalled();
    expect(trail(log)).toEqual([]);
  });

  it("retains a newer published revision when an older submission is rejected", async () => {
    const createdAt = new Date();
    db.prisma.scenarioSubmission.findUnique.mockResolvedValue({ id: "old", slug: "x", scenarioId: "s", status: "APPROVED", createdAt });
    db.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db.prisma));
    db.prisma.scenarioSubmission.findFirst.mockResolvedValue({ id: "new" });
    const res = await submissionAction(jsonRequest("/x", { note: "fix" }), ctx({ id: "old", action: "reject" }));
    expect(res.status).toBe(409);
    expect(db.prisma.scenarioSubmission.findFirst.mock.calls[0][0].where).toEqual({ scenarioId: "s", createdAt: { gt: createdAt } });
    expect(db.prisma.scenario.updateMany).not.toHaveBeenCalled();
    expect(db.prisma.scenarioSubmission.updateMany).not.toHaveBeenCalled();
  });

  it("writes nothing when the submission action is refused", async () => {
    db.prisma.scenarioSubmission.findUnique.mockResolvedValue({ id: "sub1", slug: "x", status: "UPLOADED", authorId: "a1" });
    const res = await submissionAction(jsonRequest("/x", {}), ctx({ id: "sub1", action: "approve" }));
    expect(res.status).toBe(400);
    expect(trail(log)).toEqual([]);
  });
});
