import type { PlayerSession } from "./orchestrator";

export type CriterionState = { id: string; ok: boolean; message?: string };
type Result = { status: "ok"; criteria: readonly CriterionState[] } | { status: "error" };
type Observation = Pick<PlayerSession, "id" | "status" | "checkAttempts" | "result">;

export function compareCriteria(previous: readonly CriterionState[], current: readonly CriterionState[]) {
  const valid = (rows: readonly CriterionState[]) =>
    rows.length > 0 && rows.every(row => typeof row.id === "string" && row.id.trim() && typeof row.ok === "boolean") &&
    new Set(rows.map(row => row.id)).size === rows.length;
  if (previous.length !== current.length || !valid(previous) || !valid(current)) return null;
  const before = new Map(previous.map(c => [c.id, c.ok]));
  if (current.some(c => !before.has(c.id))) return null;
  return current.map(({ id, ok }) => ({ id, previous: before.get(id)!, current: ok, changed: before.get(id) !== ok }));
}

export function compareCheckResults(previous: Result, current: Result) {
  return previous.status === "ok" && current.status === "ok" ? compareCriteria(previous.criteria, current.criteria) : null;
}

export type Observed<T extends Observation = PlayerSession> = {
  session: T;
  delta: ReturnType<typeof compareCriteria>;
};

/** Session and delta must advance together, regardless of which response arrived first. */
export function observeSession<T extends Observation>(state: Observed<T>, next: T): Observed<T> {
  const old = state.session;
  if (next.id !== old.id || ["FINISHED", "KILLED", "FAILED", "EXPIRED"].includes(old.status)) return state;
  if (next.checkAttempts < old.checkAttempts) return state;
  if (Number.isSafeInteger(next.checkAttempts) && next.checkAttempts === old.checkAttempts && old.result) {
    return { session: { ...next, result: old.result }, delta: state.delta };
  }
  const adjacent = Number.isSafeInteger(old.checkAttempts) && next.checkAttempts === old.checkAttempts + 1;
  return { session: next, delta: adjacent && old.result && next.result ? compareCheckResults(old.result, next.result) : null };
}

export function summarizeChanges(delta: Observed["delta"]) {
  const fixed = new Set(delta?.filter(row => row.changed && row.current).map(row => row.id));
  const regressed = new Set(delta?.filter(row => row.changed && !row.current).map(row => row.id));
  const text = !delta ? "" : fixed.size + regressed.size === 0 ? "без изменений" :
    [fixed.size && "исправлено " + fixed.size, regressed.size && "снова не проходит " + regressed.size].filter(Boolean).join(" · ");
  return { fixed, regressed, text };
}
