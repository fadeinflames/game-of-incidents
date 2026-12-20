import { readFile } from "node:fs/promises";
import { join } from "node:path";

type Labels = Record<string, string>;
type Series = { metric: string; labels?: Labels; points: [number, number][]; jitter?: number; linear?: boolean };
type Entry = { source: string; line: string; minute: number; repeatEverySec?: number; endMinute?: number };
export type History = {
  minutes: number;
  series: Series[];
  logs: Entry[];
  alert?: string;
  route?: { metric: string; on: string; off: string };
};
export type Profile = { history: History; dashboard: Record<string, unknown>; probe: string };
export type Batch = {
  metrics: { metric: Labels; values: number[]; timestamps: number[] }[];
  logs: { source: string; line: string; ts: number }[];
};

export type Incident = { state: "resolved" | "firing" | "route"; title: string };
export type Signals = { healthy: boolean; alternate: boolean };

// Use only operator-supplied titles in the postmortem. A missing measurement is never a recovery.
export function transitions(history: History, batch: Batch, previous: Signals) {
  const next = { ...previous };
  const events: Incident[] = [];
  const read = (name: string) => batch.metrics.find((m) => m.metric.__name__ === name)?.values[0];
  if (history.route) {
    const route = read(history.route.metric);
    if ((route === 0 || route === 1) && Boolean(route) !== previous.alternate) {
      next.alternate = Boolean(route);
      events.push({ state: "route", title: route ? history.route.on : history.route.off });
    }
  }
  const health = read("wom_incident_healthy");
  if (history.alert && (health === 0 || health === 1) && Boolean(health) !== previous.healthy) {
    next.healthy = Boolean(health);
    events.push({ state: health ? "resolved" : "firing", title: history.alert });
  }
  return { next, events };
}

function seriesKey(labels: Labels) {
  return JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)));
}

// The first live scrape includes startup traffic already represented in the prelude.
// Preserve deltas, including resets, instead of counting that traffic twice.
export type Counter = { value: number; raw?: number };
export function counterBases(history: History) {
  const bases = new Map<string, Counter>();
  for (const series of history.series) {
    if (series.linear) bases.set(seriesKey({ ...series.labels, __name__: series.metric }), { value: series.points.at(-1)![1] });
  }
  return bases;
}

export function joinCounters(batch: Batch, counters: Map<string, Counter>) {
  for (const series of batch.metrics) {
    const key = seriesKey(series.metric);
    const prior = counters.get(key);
    const raw = series.values[0]!;
    if (!prior || raw < 0) continue;
    const delta = prior.raw === undefined ? 0 : raw >= prior.raw ? raw - prior.raw : raw;
    const value = prior.value + delta;
    series.values[0] = value;
    counters.set(key, { value, raw });
  }
}

/** Counter checkpoints are written into the attempt's private metrics store, which is deleted with the stack. */
export function counterCheckpoint(counters: Map<string, Counter>, now: number, lastLogsSuccessAt: number | null): Batch {
  const metrics: Batch["metrics"] = [];
  for (const [key, counter] of counters) {
    if (counter.raw === undefined) continue;
    const labels = { __name__: "wom_internal_counter_checkpoint", series_key: Buffer.from(key).toString("base64url") };
    metrics.push({ metric: { ...labels, state: "raw" }, values: [counter.raw], timestamps: [now] });
    metrics.push({ metric: { ...labels, state: "value" }, values: [counter.value], timestamps: [now] });
  }
  metrics.push({ metric: { __name__: "wom_internal_telemetry_checkpoint", stream: "metrics" }, values: [now], timestamps: [now] });
  if (lastLogsSuccessAt !== null)
    metrics.push({ metric: { __name__: "wom_internal_telemetry_checkpoint", stream: "logs" }, values: [lastLogsSuccessAt], timestamps: [now] });
  return { metrics, logs: [] };
}

export function restoreCounterCheckpoint(items: unknown[], target: Map<string, Counter>) {
  const states = new Map<string, Partial<Counter>>();
  let metricsLastSuccessAt: number | null = null;
  let logsLastSuccessAt: number | null = null;
  for (const item of items) {
    const metric = (item as { metric?: Record<string, unknown> })?.metric;
    const rawValue = (item as { value?: unknown })?.value;
    const value = Array.isArray(rawValue) ? Number(rawValue[1]) : Number(rawValue);
    if (!Number.isFinite(value)) continue;
    if (metric?.__name__ === "wom_internal_telemetry_checkpoint") {
      if (metric.stream === "metrics") metricsLastSuccessAt = value;
      else if (metric.stream === "logs") logsLastSuccessAt = value;
      continue;
    }
    if (metric?.__name__ !== "wom_internal_counter_checkpoint" || typeof metric.series_key !== "string") continue;
    let key: string;
    try { key = Buffer.from(metric.series_key, "base64url").toString("utf8"); JSON.parse(key); } catch { continue; }
    const state = states.get(key) ?? {};
    if (metric.state === "raw") state.raw = value;
    else if (metric.state === "value") state.value = value;
    states.set(key, state);
  }
  for (const [key, state] of states) if (state.raw !== undefined && state.value !== undefined) target.set(key, { raw: state.raw, value: state.value });
  return { metricsLastSuccessAt, logsLastSuccessAt };
}

export type TelemetryStage = "probe" | "metrics" | "logs";
export class TelemetryWriteError extends Error {
  constructor(readonly stage: "metrics" | "logs", readonly status?: number, cause?: unknown) {
    super(`${stage} telemetry write failed${status ? ` (${status})` : ""}`);
    this.name = "TelemetryWriteError";
    if (cause !== undefined) this.cause = cause;
  }
}

export async function readProfile(root: string, slug: string): Promise<Profile> {
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(slug)) throw new Error("Invalid telemetry profile");
  const read = (file: string) => readFile(join(root, slug, file), "utf8");
  const [history, dashboard, probe] = await Promise.all([read("history.json"), read("dashboard.json"), read("probe.sh")]);
  return { history: JSON.parse(history), dashboard: JSON.parse(dashboard), probe };
}

// The history ends immediately before handover. Never generate a future recovery.
export function historyBatch(history: History, now: number): Batch {
  if (
    !Number.isInteger(history.minutes) ||
    history.minutes < 1 ||
    history.minutes > 360 ||
    history.series.length > 200 ||
    history.logs.length > 1000
  )
    throw new Error("Oversized history");
  const batch: Batch = { metrics: [], logs: [] };
  for (const { metric, labels, points, jitter = 0, linear = false } of history.series) {
    if (
      !points.length ||
      points.some(
        ([m, v], i) =>
          !Number.isFinite(m) || !Number.isFinite(v) || m > 0 || m < -history.minutes || (i > 0 && m <= points[i - 1]![0]),
      )
    )
      throw new Error(`Invalid history: ${metric}`);
    const values: number[] = [],
      timestamps: number[] = [];
    let i = 0;
    for (let seconds = -history.minutes * 60; seconds < 0; seconds += 10) {
      const t = seconds / 60;
      if (t < points[0]![0]) continue;
      while (i + 1 < points.length && points[i + 1]![0] <= t) i++;
      const [m, v] = points[i]!;
      const next = points[i + 1];
      const y = linear && next ? v + ((next[1] - v) * (t - m)) / (next[0] - m) : v;
      values.push(y + jitter * Math.sin(seconds * 19 + i));
      timestamps.push(now + seconds * 1000);
    }
    if (values.length) batch.metrics.push({ metric: { ...labels, __name__: metric }, values, timestamps });
  }
  for (const { source, line, minute, repeatEverySec, endMinute } of history.logs) {
    if (
      !Number.isFinite(minute) ||
      minute > 0 ||
      minute < -history.minutes ||
      (repeatEverySec !== undefined && (!Number.isFinite(repeatEverySec) || repeatEverySec < 1))
    )
      throw new Error("Invalid log interval");
    const until = Math.min(0, endMinute ?? (repeatEverySec ? 0 : minute));
    for (let s = minute * 60; s <= until * 60; s += repeatEverySec ?? Infinity) {
      if (batch.logs.length >= 10000) throw new Error("Too many history lines");
      const ts = now + Math.round(s * 1000);
      batch.logs.push({ source, ts, line: line.replaceAll("{{timestamp}}", new Date(ts).toISOString()) });
    }
  }
  return batch;
}

// Runtime output crosses an untrusted boundary. Keep each sample bounded, never accept
// endpoints, request headers, file names or metric timestamps from the sandbox.
export function probeBatch(stdout: string, now: number, seen: Map<string, number>, since: number): Batch {
  const batch: Batch = { metrics: [], logs: [] };
  for (const [key, ts] of seen) if (ts < now - 900_000) seen.delete(key);
  for (const raw of stdout.split("\n").slice(0, 500)) {
    if (!raw || raw.length > 4096) continue;
    let item;
    try {
      item = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof item?.metric === "string" && /^[a-zA-Z_:][a-zA-Z0-9_:]{0,119}$/.test(item.metric) && Number.isFinite(item.value)) {
      const labels = item.labels ?? {};
      if (
        typeof labels !== "object" ||
        Array.isArray(labels) ||
        Object.keys(labels).length > 20 ||
        Object.entries(labels).some(
          ([k, v]) => !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(k) || k.startsWith("__") || typeof v !== "string" || v.length > 160,
        )
      )
        continue;
      batch.metrics.push({ metric: { ...labels, __name__: item.metric }, values: [item.value], timestamps: [now] });
    } else if (
      typeof item?.source === "string" &&
      /^[a-zA-Z0-9._-]{1,63}$/.test(item.source) &&
      typeof item.line === "string" &&
      item.line.length &&
      item.line.length <= 2048
    ) {
      const parsed = Date.parse(item.line.split(" ", 1)[0]);
      const stamp = Number.isSafeInteger(item.ts) ? item.ts : Number.isFinite(parsed) ? parsed : now;
      if (stamp > now + 5000 || stamp < since - 120_000) continue;
      const key = JSON.stringify([item.source, stamp, item.line]);
      if (seen.has(key)) continue;
      if (seen.size >= 3000) seen.delete(seen.keys().next().value!);
      seen.set(key, now);
      batch.logs.push({ source: item.source, line: item.line, ts: Math.min(now, stamp) });
    }
  }
  return batch;
}

export async function writeBatch(batch: Batch, endpoints: { metrics: string; logs: string }, signal: AbortSignal, onSuccess?: (stage: "metrics" | "logs") => void) {
  async function send(url: string, body: string, stage: "metrics" | "logs") {
    let r: Response;
    try {
      r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        redirect: "error",
      });
    } catch (error) {
      throw new TelemetryWriteError(stage, undefined, error);
    }
    await r.body?.cancel();
    if (!r.ok) throw new TelemetryWriteError(stage, r.status);
    onSuccess?.(stage);
  }
  if (batch.metrics.length)
    await send(endpoints.metrics + "/api/v1/import", batch.metrics.map((x) => JSON.stringify(x)).join("\n") + "\n", "metrics");
  else onSuccess?.("metrics");
  const groups = new Map<string, string[][]>();
  for (const { source, line, ts } of batch.logs.sort((a, b) => a.ts - b.ts)) {
    const entries = groups.get(source) ?? [];
    entries.push([String(ts) + "000000", line]);
    groups.set(source, entries);
  }
  if (groups.size)
    await send(
      endpoints.logs + "/loki/api/v1/push",
      JSON.stringify({
        streams: Array.from(groups, ([source, values]) => ({ stream: { source, service_name: source }, values })),
      }),
      "logs",
    );
}
