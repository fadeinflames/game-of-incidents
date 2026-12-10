import type { SessionStatus } from "@wom/db";
import { ACTIVE_SESSION_STATUSES } from "./labels";

export const HISTORY_PAGE_SIZE = 30;
export const HISTORY_OUTCOMES = ["all", "solved", "stopped", "expired", "failed", "active"] as const;
export type HistoryOutcome = (typeof HISTORY_OUTCOMES)[number];

export type HistorySearchParams = Record<string, string | string[] | undefined>;

export type HistoryCursor = { createdAt: Date; id: string };

const STATUS_BY_OUTCOME: Record<Exclude<HistoryOutcome, "all">, SessionStatus[]> = {
  solved: ["FINISHED"],
  stopped: ["KILLED"],
  expired: ["EXPIRED"],
  failed: ["FAILED"],
  active: [...ACTIVE_SESSION_STATUSES],
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseHistoryParams(params: HistorySearchParams) {
  const q = (first(params.q) ?? "").trim().slice(0, 80);
  const rawOutcome = first(params.outcome);
  const outcome = HISTORY_OUTCOMES.includes(rawOutcome as HistoryOutcome) ? rawOutcome as HistoryOutcome : "all";
  const cursor = decodeHistoryCursor(first(params.cursor));
  const direction = cursor && first(params.direction) === "prev" ? "prev" as const : "next" as const;
  return { q, outcome, cursor, direction };
}

export function historyWhere(userId: string, q: string, outcome: HistoryOutcome) {
  return {
    userId,
    ...(q ? { scenario: { title: { contains: q, mode: "insensitive" as const } } } : {}),
    ...(outcome === "all" ? {} : { status: { in: STATUS_BY_OUTCOME[outcome] } }),
  };
}

export function encodeHistoryCursor(cursor: HistoryCursor): string {
  return `${cursor.createdAt.toISOString()}~${cursor.id}`;
}

export function decodeHistoryCursor(raw: string | undefined): HistoryCursor | null {
  if (!raw || raw.length > 120) return null;
  const sep = raw.indexOf("~");
  if (sep < 1 || sep === raw.length - 1) return null;
  const createdAt = new Date(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (!Number.isFinite(createdAt.getTime()) || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return null;
  return { createdAt, id };
}

export function historyPageWhere(baseWhere: ReturnType<typeof historyWhere>, cursor: HistoryCursor | null, direction: "next" | "prev") {
  if (!cursor) return baseWhere;
  const op = direction === "next" ? "lt" : "gt";
  return {
    ...baseWhere,
    OR: [
      { createdAt: { [op]: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [op]: cursor.id } },
    ],
  };
}

export function historyPageHref(params: { q: string; outcome: HistoryOutcome }, cursor: HistoryCursor, direction: "next" | "prev") {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.outcome !== "all") search.set("outcome", params.outcome);
  search.set("cursor", encodeHistoryCursor(cursor));
  search.set("direction", direction);
  return `/history?${search.toString()}`;
}

export function historyFirstPageHref(params: { q: string; outcome: HistoryOutcome }) {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.outcome !== "all") search.set("outcome", params.outcome);
  const query = search.toString();
  return query ? `/history?${query}` : "/history";
}

