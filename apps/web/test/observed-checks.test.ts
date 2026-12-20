import { describe, expect, it } from "vitest";
import { observeSession, summarizeChanges, type Observed } from "@/lib/session-result-comparison";

const first = { id: "one", status: "RUNNING", checkAttempts: 1, result: { status: "ok", passed: false,
  criteria: ["api", "requests", "delivery"].map((id, i) => ({ id, message: id, ok: i !== 1 })) } } as const;
const second = { ...first, checkAttempts: 2, result: { ...first.result,
  criteria: first.result.criteria.map((row, i) => ({...row, ok: i !== 2})).reverse() } };
type Check = Pick<Observed["session"], "id" | "checkAttempts" | "status" | "result">;
const initial: Observed<Check> = { session: first, delta: null };
describe("observed checks", () => {
  it("preserves equal-score changes through retries and out-of-order polls", () => {
    const changed = observeSession(initial, second);
    expect(summarizeChanges(changed.delta).text).toBe("исправлено 1 · снова не проходит 1");
    expect(observeSession(changed, second)).toEqual(changed);
    expect(observeSession(changed, first)).toBe(changed);
    expect(observeSession(changed, { ...second, id: "foreign" })).toBe(changed);
    const ended = observeSession(changed, { ...second, status: "FINISHED" });
    expect(observeSession(ended, second)).toBe(ended);
  });
  it("skips gaps, errors and reordered equal values", () => {
    const gap = { ...second, checkAttempts: 3 };
    const failed = observeSession(initial, { ...second, result: { status: "error", error: "timeout" } });
    expect(failed.delta).toBeNull();
    expect(observeSession(failed, gap).delta).toBeNull();
    expect(observeSession(initial, gap).delta).toBeNull();
    const reordered = observeSession(initial, { ...second, result: { ...first.result, criteria: [...first.result.criteria].reverse() } });
    expect(summarizeChanges(reordered.delta).text).toBe("без изменений");
  });
});
