export type TimelineKind = "ready" | "hint" | "check" | "incident" | "finished" | "gap";

export type SessionTimelineEntry = {
  kind: TimelineKind;
  offsetSeconds: number;
  label: string;
};

type StoredEvent = { kind: string; payload: unknown; createdAt: Date };

const INCIDENT_STATE_LABEL: Record<"firing" | "resolved" | "route", string> = {
  firing: "Сработал алерт",
  resolved: "Алерт закрыт",
  route: "Смена маршрута",
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function safeTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!title) return null;
  // An incident title is intentionally shown, but reject values that look like credentials or private endpoints.
  if (
    /https?:\/\/|\bwww\.|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(title) ||
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(title) ||
    /\b(?:password|passwd|secret|token|api[_ -]?key|authorization|bearer)\s*[:=]/i.test(title) ||
    /\b[A-F0-9]{32,}\b/i.test(title) || /\b[A-Z0-9_-]{48,}\b/i.test(title)
  ) return null;
  return title;
}

function timestamp(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Projects stored audit events into the small, player-safe timeline model. */
export function projectSessionTimeline(
  events: readonly StoredEvent[],
  readyAt: Date | string | null,
  finishedAt: Date | string | null,
  totalEvents = events.length,
): SessionTimelineEntry[] {
  const start = timestamp(readyAt);
  if (start === null) return [];

  const projected: { kind: TimelineKind; at: number; label: string }[] = [];
  // Input is chronological. Reserve space for the actual readyAt, a gap marker and completion on long runs.
  const truncated = totalEvents > 99;
  const tail = events.slice(truncated ? -97 : -99);
  if (truncated) {
    projected.push({ kind: "ready", at: start, label: "Стенд готов" });
    projected.push({ kind: "gap", at: start, label: `Пропущено ранних записей журнала — ${totalEvents - tail.length}` });
  }
  for (const event of tail) {
    const at = timestamp(event.createdAt);
    if (at === null) continue;
    const payload = record(event.payload);
    if (!payload) continue;

    if (event.kind === "status" && payload.to === "RUNNING" && !truncated) {
      projected.push({ kind: "ready", at, label: "Стенд готов" });
    } else if (event.kind === "hint" && Number.isInteger(payload.level) && Number(payload.level) >= 1 && Number(payload.level) <= 9) {
      projected.push({ kind: "hint", at, label: `Открыта подсказка ${Number(payload.level)}` });
    } else if (event.kind === "check" && typeof payload.passed === "boolean") {
      projected.push({ kind: "check", at, label: payload.passed ? "Проверка пройдена" : "Проверка не пройдена" });
    } else if (event.kind === "incident" && typeof payload.state === "string" && Object.hasOwn(INCIDENT_STATE_LABEL, payload.state)) {
      const state = payload.state as keyof typeof INCIDENT_STATE_LABEL;
      const title = safeTitle(payload.title);
      projected.push({ kind: "incident", at, label: title ? `${INCIDENT_STATE_LABEL[state]}: ${title}` : INCIDENT_STATE_LABEL[state] });
    }
  }

  const finish = timestamp(finishedAt);
  projected.sort((a, b) => a.at - b.at);
  // The passing check event is inserted just after the session's finishedAt transaction.
  if (finish !== null) {
    for (const entry of projected) entry.at = Math.min(finish, entry.at);
    projected.push({ kind: "finished", at: finish, label: "Сессия завершена" });
  }

  return projected.slice(-100).map(({ kind, at, label }) => ({
    kind,
    offsetSeconds: Math.max(0, Math.round((at - start) / 1000)),
    label,
  }));
}
