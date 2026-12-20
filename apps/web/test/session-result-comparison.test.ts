import { describe, expect, it } from "vitest";
import { compareCheckResults, compareCriteria } from "@/lib/session-result-comparison";

describe("session check comparison", () => {
  it("compares criteria by stable id when their status changes", () => {
    const previous = [
      { id: "api", ok: true, message: "" },
      { id: "requests", ok: false, message: "" },
      { id: "delivery", ok: true, message: "" },
    ];
    const current = [
      { id: "api", ok: true, message: "" },
      { id: "requests", ok: true, message: "" },
      { id: "delivery", ok: false, message: "" },
    ];

    expect(compareCriteria(previous, current)).toEqual([
      { id: "api", previous: true, current: true, changed: false },
      { id: "requests", previous: false, current: true, changed: true },
      { id: "delivery", previous: true, current: false, changed: true },
    ]);
  });

  it("does not show a delta when criterion IDs differ", () => {
    expect(compareCriteria(
      [{ id: "old", ok: true, message: "" }],
      [{ id: "new", ok: false, message: "" }],
    )).toBeNull();
  });

  it("compares reordered criteria by ID", () => {
    expect(compareCriteria(
      [{ id: "api", ok: true }, { id: "requests", ok: false }],
      [{ id: "requests", ok: true }, { id: "api", ok: true }],
    )).toEqual([
      { id: "requests", previous: false, current: true, changed: true },
      { id: "api", previous: true, current: true, changed: false },
    ]);
  });

  it("declines duplicate IDs and errors instead of guessing", () => {
    expect(compareCriteria([{ id: "api", ok: false }, { id: "api", ok: true }], [{ id: "api", ok: true }])).toBeNull();
    expect(compareCheckResults({ status: "error" }, { status: "ok", criteria: [{ id: "api", ok: true }] })).toBeNull();
    expect(compareCheckResults({ status: "ok", criteria: [{ id: "api", ok: true }] }, { status: "error" })).toBeNull();
  });
});
