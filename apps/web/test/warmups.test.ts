import { describe, expect, it } from "vitest";
import { gradeWarmup, questionFor, tasks } from "../src/lib/warmups";

describe("warmup questions", () => {
  it("publishes two answer-free variants with the expected task metadata", () => {
    expect(tasks.map(({ id }) => id)).toEqual(["traffic", "statuses", "selector", "attempts"]);
    for (const task of tasks) for (const variant of ["a", "b"]) {
      const question = questionFor(task.id, variant);
      expect(question).not.toBeNull();
      expect(question).toMatchObject({ id: task.id, variant, revision: 1 });
      expect(JSON.stringify(question)).not.toMatch(/"answer"|"correctExplanation"|"answerExplanations"/);
    }
    expect(questionFor("unknown", "a")).toBeNull();
    expect(questionFor("traffic", "c")).toBeNull();
  });

  it("grades traffic by version, explanation points at the selected wrong interpretation", () => {
    expect(gradeWarmup("traffic", "a", 1, ["zone-half"])?.correct).toBe(true);
    expect(gradeWarmup("traffic", "a", 1, ["equal-zones"])?.explanation).toContain("9 900");
    expect(gradeWarmup("traffic", "a", 1, ["zone-only"])?.explanation).toContain("только в зоне A");
    expect(gradeWarmup("traffic", "b", 1, ["zone-large"])?.correct).toBe(true);
    expect(gradeWarmup("traffic", "a", 2, ["zone-half"])).toBeNull();
  });

  it("checks code forecasts and reports the boundary that excludes 500 or 600", () => {
    expect(gradeWarmup("statuses", "a", 1, ["503"])?.correct).toBe(true);
    expect(gradeWarmup("statuses", "a", 1, ["500"])?.explanation).toContain("Строгий знак");
    expect(gradeWarmup("statuses", "b", 1, ["502", "500", "502"])?.correct).toBe(true);
    expect(gradeWarmup("statuses", "b", 1, ["500", "600"])?.explanation).toContain("верхней границей");
    expect(gradeWarmup("statuses", "b", 1, [])?.correct).toBe(false);
  });

  it("matches selector rows as a set and explains each mismatched label", () => {
    expect(gradeWarmup("selector", "a", 1, ["B"])?.correct).toBe(true);
    expect(gradeWarmup("selector", "a", 1, ["A"])?.explanation).toContain("track=blue");
    expect(gradeWarmup("selector", "a", 1, ["C"])?.explanation).toContain("app=worker");
    expect(gradeWarmup("selector", "b", 1, ["B", "A", "A"])?.correct).toBe(true);
  });

  it("grades row counts and unique request ids without inferring delivery outcome", () => {
    expect(gradeWarmup("attempts", "a", 1, ["u2", "n3"])?.correct).toBe(true);
    expect(gradeWarmup("attempts", "a", 1, ["n3", "u1"])?.explanation).toContain("два разных ID");
    expect(gradeWarmup("attempts", "b", 1, ["u3", "n3"])?.correct).toBe(true);
    expect(gradeWarmup("attempts", "b", 1, ["n3", "u2"])?.explanation).toContain("три разных request_id");
  });

  it("returns null for malformed or unknown input but grades incomplete multiple selections as wrong", () => {
    expect(gradeWarmup("missing", "a", 1, [])).toBeNull();
    expect(gradeWarmup("statuses", "x", 1, ["500"])).toBeNull();
    expect(gradeWarmup("statuses", "a", 0, ["503"])).toBeNull();
    expect(gradeWarmup("statuses", "a", 1, ["unknown"])).toBeNull();
    expect(gradeWarmup("statuses", "b", 1, ["500"])?.correct).toBe(false);
  });
});
