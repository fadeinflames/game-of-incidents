import { describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { allowedGrafanaRequest, ObservationManager } from "../../src/observability";
import {
  counterBases,
  counterCheckpoint,
  historyBatch,
  joinCounters,
  probeBatch,
  readProfile,
  restoreCounterCheckpoint,
  transitions,
  writeBatch,
  type History,
} from "../../src/telemetry";

const now = Date.parse("2026-03-19T13:00:00Z");
const profile: History = {
  minutes: 2,
  alert: "Error rate",
  route: { metric: "use_backup", on: "Backup", off: "Primary" },
  series: [
    {
      metric: "requests_total",
      labels: { status: "200", zone: "east" },
      linear: true,
      points: [
        [-2, 50],
        [0, 62],
      ],
    },
  ],
  logs: [{ source: "app", minute: -1, line: "{{timestamp}} timeout", repeatEverySec: 30, endMinute: -0.5 }],
};
const scrape = (...items: unknown[]) => probeBatch(items.map((x) => JSON.stringify(x)).join("\n"), now, new Map(), now);

describe("training telemetry", () => {
  it("uses only the prelude and bounds history expansion", async () => {
    const batch = historyBatch(profile, now);
    expect(batch.metrics[0]!.timestamps).toHaveLength(12);
    expect(batch.metrics[0]!.timestamps.at(-1)).toBe(now - 10000);
    expect(batch.metrics[0]!.values.at(-1)).toBe(61);
    expect(batch.logs.map((l) => l.line)).toEqual(["2026-03-19T12:59:00.000Z timeout", "2026-03-19T12:59:30.000Z timeout"]);
    expect(() => historyBatch({ ...profile, minutes: 999 }, now)).toThrow();
    expect(() => historyBatch({ ...profile, logs: [{ source: "x", line: "future", minute: 1 }] }, now)).toThrow();
    await expect(readProfile("test", "../bad")).rejects.toThrow("Invalid telemetry profile");
  });
  it("bridges each counter by label set and keeps live deltas across a reset", () => {
    const state = counterBases(profile);
    const values = [19, 20, 25, 2].map((value) => {
      const batch = scrape({ metric: "requests_total", labels: { zone: "east", status: "200" }, value });
      joinCounters(batch, state);
      return batch.metrics[0]!.values[0];
    });
    expect(values).toEqual([62, 63, 68, 70]);
  });
  it("restores the raw source and published total from the attempt's metrics store", () => {
    const state = counterBases(profile);
    for (const raw of [19, 20, 25, 2]) {
      const batch = scrape({ metric: "requests_total", labels: { zone: "east", status: "200" }, value: raw });
      joinCounters(batch, state);
    }
    const checkpoint = counterCheckpoint(state, now, now - 10_000);
    const restored = counterBases(profile);
    const restoredAt = restoreCounterCheckpoint(checkpoint.metrics.map((sample) => ({
      metric: sample.metric,
      value: [now / 1000, String(sample.values[0])],
    })), restored);
    const next = scrape({ metric: "requests_total", labels: { zone: "east", status: "200" }, value: 3 });
    joinCounters(next, restored);
    expect(next.metrics[0]!.values[0]).toBe(71);
    expect(restoredAt).toEqual({ metricsLastSuccessAt: now, logsLastSuccessAt: now - 10_000 });
  });
  it("discards malicious labels, stale logs, duplicate log lines and forged timestamps", () => {
    const state = new Map<string, number>();
    const input = [
      { metric: "safe", value: 2, timestamp: 1 },
      { metric: "bad", labels: { __name__: "safe" }, value: 1 },
      { metric: "bad", labels: { manual: {} }, value: 2 },
      { source: "app", line: "ignore", ts: now - 121000 },
      { source: "app", line: "future", ts: now + 6000 },
      { source: "app", line: "kept", ts: now - 1 },
      { source: "app", line: "kept", ts: now - 1 },
      { source: "../path", line: "ignore" },
    ]
      .map((x) => JSON.stringify(x))
      .join("\n");
    const result = probeBatch(input, now, state, now);
    expect(result.logs).toEqual([{ source: "app", line: "kept", ts: now - 1 }]);
    expect(result.metrics).toEqual([{ metric: { __name__: "safe" }, values: [2], timestamps: [now] }]);
    expect(probeBatch(input, now, state, now).logs).toEqual([]);
  });
  it("classifies metrics and log delivery failures separately", async () => {
    const batch = { metrics: [{ metric: { __name__: "x" }, values: [1], timestamps: [now] }], logs: [{ source: "app", line: "line", ts: now }] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    await expect(writeBatch(batch, { metrics: "http://metrics", logs: "http://logs" }, new AbortController().signal))
      .rejects.toMatchObject({ name: "TelemetryWriteError", stage: "metrics", status: 503 });
    const send = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", send);
    await expect(writeBatch(batch, { metrics: "http://metrics", logs: "http://logs" }, new AbortController().signal))
      .rejects.toMatchObject({ name: "TelemetryWriteError", stage: "logs", status: 429 });
    const emptyWrite = vi.fn();
    await writeBatch({ metrics: [], logs: [] }, { metrics: "http://metrics", logs: "http://logs" }, new AbortController().signal, emptyWrite);
    expect(emptyWrite.mock.calls).toEqual([["metrics"]]);
    vi.unstubAllGlobals();
  });

  it("keeps Loki's ready time through an empty poll and counts consecutive probe failures", async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const id = "c" + "e".repeat(24);
    let finishLoki!: (response: Response) => void;
    const lokiPending = new Promise<Response>((resolve) => { finishLoki = resolve; });
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.includes("/loki/api/v1/push")) return lokiPending;
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetch);
    const samples = [
      { exitCode: 0, stdout: `${JSON.stringify({ metric: "up", value: 1 })}\n${JSON.stringify({ source: "app", line: "one log", ts: started })}`, stderr: "", timedOut: false, outputTooLarge: false },
      { exitCode: 0, stdout: JSON.stringify({ metric: "up", value: 1 }), stderr: "", timedOut: false, outputTooLarge: false },
      { exitCode: 1, stdout: "", stderr: "probe error", timedOut: false, outputTooLarge: false },
      { exitCode: 1, stdout: "", stderr: "probe error", timedOut: false, outputTooLarge: false },
    ];
    const runScript = vi.fn(async () => samples.shift()!);
    const manager = new ObservationManager({} as never, { runScript } as never, {} as never, ".", new Set(["test"]), "https://training.example");
    const telemetry = { metricsLastSuccessAt: started, logsLastSuccessAt: started - 20_000, lastLogAt: started - 30_000, metricsError: null, logsError: null, consecutiveFailures: 0, historyLost: false };
    const watch = (manager as unknown as { watch: (...args: unknown[]) => void }).watch;
    watch.call(manager, id, {} as never, { metrics: "http://metrics", logs: "http://logs", grafana: "http://grafana" }, { history: { ...profile, logs: [] }, dashboard: {}, probe: "" }, started, undefined, new Map(), telemetry);
    const status = () => (manager as unknown as { active: Map<string, { telemetry: typeof telemetry }> }).active.get(id)!.telemetry;
    const waitForCalls = async (count: number) => {
      for (let i = 0; i < 30 && fetch.mock.calls.length < count; i++) await Promise.resolve();
      expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(count);
    };
    const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
    try {
      await waitForCalls(2);
      expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(["http://metrics/api/v1/import", "http://logs/loki/api/v1/push"]);
      expect(status()).toMatchObject({ logsError: null, logsLastSuccessAt: started - 20_000, consecutiveFailures: 0 });
      finishLoki(new Response(null, { status: 503 }));
      await flush();
      expect(status()).toMatchObject({ logsError: "logs_write", logsLastSuccessAt: started - 20_000, lastLogAt: started - 30_000, consecutiveFailures: 1 });
      await vi.advanceTimersByTimeAsync(10_000);
      await waitForCalls(4);
      await flush();
      expect(status()).toMatchObject({ logsError: null, logsLastSuccessAt: started + 10_000, lastLogAt: started - 30_000, consecutiveFailures: 0 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(runScript).toHaveBeenCalledTimes(3);
      expect(status()).toMatchObject({ metricsError: "probe", logsLastSuccessAt: started + 10_000, consecutiveFailures: 1 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(runScript).toHaveBeenCalledTimes(4);
      expect(status()).toMatchObject({ metricsError: "probe", logsLastSuccessAt: started + 10_000, consecutiveFailures: 2 });
    } finally {
      (manager as unknown as { active: Map<string, { abort: AbortController }> }).active.get(id)?.abort.abort();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
  it("reports route and recovery separately, never from missing samples or raw log text", () => {
    const state = { healthy: false, alternate: false };
    const live = scrape(
      { metric: "use_backup", value: 1 },
      { metric: "wom_incident_healthy", value: 1 },
      { source: "app", line: "private" },
    );
    const changed = transitions(profile, live, state);
    expect(changed.events).toEqual([
      { state: "route", title: "Backup" },
      { state: "resolved", title: "Error rate" },
    ]);
    expect(transitions(profile, live, changed.next).events).toEqual([]);
    expect(transitions(profile, scrape(), changed.next).events).toEqual([]);
    expect(transitions(profile, scrape({ metric: "wom_incident_healthy", value: 0 }), changed.next).events).toEqual([
      { state: "firing", title: "Error rate" },
    ]);
  });
});
describe("session Grafana boundary", () => {
  it("permits Explore metadata, dashboards and queries only through read endpoints", () => {
    for (const path of [
      "/d/incident/incident",
      "/api/datasources/uid/metrics/resources/api/v1/labels",
      "/api/datasources/proxy/uid/logs/loki/api/v1/label/source/values",
    ]) {
      expect(allowedGrafanaRequest("GET", path)).toBe(true);
    }
    expect(allowedGrafanaRequest("POST", "/api/ds/query")).toBe(true);
    expect(allowedGrafanaRequest("POST", "/api/datasources/uid/metrics/resources/api/v1/query_exemplars")).toBe(true);
    expect(allowedGrafanaRequest("GET", "/api/datasources/correlations")).toBe(true);
    expect(allowedGrafanaRequest("GET", "/apis/dashboard.grafana.app")).toBe(true);
    expect(allowedGrafanaRequest("GET", "/apis/discovery/v1alpha2/manifests")).toBe(true);
    for (const path of [
      "/login",
      "/api/admin/users",
      "/api/unknown/future-service",
      "/public//api/admin",
      "/api/datasources/proxy/uid/metrics/api/v1/admin/tsdb/delete_series",
      "/api/datasources/uid/metrics/resources/other",
      "/api/%2e%2e/admin",
      "/public/../api/admin",
      "/api/plugins/foo/resources/test",
    ]) {
      expect(allowedGrafanaRequest("GET", path), path).toBe(false);
    }
    expect(allowedGrafanaRequest("POST", "/api/dashboards/db")).toBe(false);
    expect(allowedGrafanaRequest("DELETE", "/api/ds/query")).toBe(false);
  });

  it("cleans only the expired stack, removes volumes and retries a failed cleanup on the next sweep", async () => {
    const id = "c" + "a".repeat(24);
    const labels = { "wom.training-observability": "1", "wom.observation-id": id };
    const remove = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
    const removeNet = vi.fn();
    const removeVolume = vi.fn();
    const disconnect = vi.fn();
    const docker = {
      listNetworks: vi.fn(async () => [{ Labels: labels }]).mockResolvedValueOnce([]),
      listContainers: vi.fn(async () => [{ Id: "logs", Labels: labels }]),
      listVolumes: async () => ({ Volumes: [] }),
      getContainer: (name: string) => (name === "logs" ? { remove } : { inspect: async () => ({ Id: "self" }) }),
      getNetwork: () => ({ inspect: async () => ({ Labels: labels, Containers: { self: {} } }), disconnect, remove: removeNet }),
      getVolume: () => ({ remove: removeVolume }),
    };
    const db = {
      trainingSession: { findUnique: async () => ({ status: "RUNNING", expiresAt: new Date(0), scenario: { slug: "test" } }) },
    };
    const manager = new ObservationManager(
      docker as never,
      {} as never,
      db as never,
      ".",
      new Set(["test"]),
      "https://training.example",
    );
    await manager.reconcile();
    expect(removeNet).not.toHaveBeenCalled();
    await manager.reconcile();
    expect(docker.listContainers).toHaveBeenCalledWith({
      all: true,
      filters: { label: ["wom.training-observability=1", "wom.observation-id=" + id] },
    });
    expect(remove).toHaveBeenCalledWith({ force: true, v: true });
    expect(disconnect).toHaveBeenCalledWith({ Container: "self", Force: true });
    expect(removeNet).toHaveBeenCalledTimes(1);
    expect(removeVolume).toHaveBeenCalledTimes(1);
  });
  it("does not start containers for an unconfigured scenario", async () => {
    const db = { trainingSession: { findUnique: async () => ({ scenario: { slug: "plain" } }) } };
    const createNetwork = vi.fn();
    const manager = new ObservationManager(
      { createNetwork } as never,
      {} as never,
      db as never,
      ".",
      new Set(["test"]),
      "https://training.example",
    );
    await manager.start("not-an-id", {} as never, new AbortController().signal);
    expect(createNetwork).not.toHaveBeenCalled();
  });

  it("restarts stopped observability components and exposes the recovered session status", async () => {
    const id = "c" + "b".repeat(24);
    const labels = { "wom.training-observability": "1", "wom.observation-id": id };
    const starts = rolesForTest().map(() => vi.fn());
    const containers = new Map(rolesForTest().map((role, i) => {
      let running = false;
      return [`wom-obs-${id}-${role}`, {
        inspect: vi.fn(async () => ({
          Id: role,
          State: { Running: running },
          Config: { Labels: labels, Env: ["GF_SECURITY_ADMIN_PASSWORD=test-only"] },
          NetworkSettings: { Networks: { [`wom-obs-${id}`]: { IPAddress: `172.20.0.${i + 2}` } } },
        })),
        start: vi.fn(async () => { running = true; starts[i]!(); }),
      }];
    }));
    const docker = {
      listNetworks: async () => [{ Labels: labels }],
      listContainers: async () => [],
      listVolumes: async () => ({ Volumes: [] }),
      createVolume: vi.fn(),
      getContainer: (name: string) => containers.get(name) ?? { inspect: async () => ({ Id: "self" }) },
      getNetwork: () => ({ inspect: async () => ({ Labels: labels, Internal: true, Containers: {} }), connect: vi.fn(), disconnect: vi.fn(), remove: vi.fn() }),
      getVolume: () => ({ remove: vi.fn() }),
    };
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/api/v1/query")) return new Response(JSON.stringify({ status: "success", data: { result: [] } }), { status: 200 });
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetch);
    const manager = new ObservationManager(
      docker as never,
      { runScript: async () => ({ exitCode: 0, stdout: JSON.stringify({ metric: "up", value: 1 }), stderr: "", timedOut: false, outputTooLarge: false }) } as never,
      {
        trainingSession: { findUnique: async () => ({ status: "RUNNING", expiresAt: null, readyAt: new Date(now), runtimeHandle: {}, scenario: { slug: "redial-storm" } }) },
        sessionEvent: { findMany: async () => [] },
      } as never,
      resolve(process.cwd(), "../../deploy/observability/profiles"),
      new Set(["redial-storm"]),
      "https://training.example",
    );
    try {
      await manager.reconcile();
      expect(starts.every((start) => start.mock.calls.length === 1)).toBe(true);
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/api/datasources"))).toBe(true);
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/api/dashboards/db"))).toBe(true);
      expect(manager.status(id)).toMatchObject({ warning: true, historyLost: true });
    } finally {
      await manager.stop(id);
      vi.unstubAllGlobals();
    }
  });

  it("reaps a labeled attempt volume even when its network and containers are already gone", async () => {
    const id = "c" + "d".repeat(24);
    const labels = { "wom.training-observability": "1", "wom.observation-id": id };
    const removeVolume = vi.fn();
    const docker = {
      listNetworks: async () => [],
      listContainers: async () => [],
      listVolumes: async () => ({ Volumes: [{ Labels: labels }] }),
      getNetwork: () => ({ inspect: async () => { throw Object.assign(new Error("missing"), { statusCode: 404 }); } }),
      getVolume: () => ({ remove: removeVolume }),
    };
    const manager = new ObservationManager(
      docker as never,
      {} as never,
      { trainingSession: { findUnique: async () => ({ status: "FINISHED", expiresAt: null, scenario: { slug: "redial-storm" } }) } } as never,
      ".",
      new Set(["redial-storm"]),
      "https://training.example",
    );
    await manager.reconcile();
    expect(removeVolume).toHaveBeenCalledTimes(1);
  });

  it("does not adopt a session after stop aborts checkpoint restoration", async () => {
    const id = "c" + "f".repeat(24);
    const labels = { "wom.training-observability": "1", "wom.observation-id": id };
    const containers = new Map(rolesForTest().map((role, i) => [`wom-obs-${id}-${role}`, {
      inspect: async () => ({
        State: { Running: true, StartedAt: new Date(now - 60_000).toISOString() },
        Config: { Labels: labels, Env: ["GF_SECURITY_ADMIN_PASSWORD=test-only"] },
        NetworkSettings: { Networks: { [`wom-obs-${id}`]: { IPAddress: `172.20.1.${i + 2}` } } },
      }),
      start: vi.fn(),
    }]));
    const docker = {
      listNetworks: async () => [{ Labels: labels }],
      listContainers: async () => [],
      listVolumes: async () => ({ Volumes: [] }),
      getContainer: (name: string) => containers.get(name) ?? { inspect: async () => ({ Id: "self" }) },
      getNetwork: () => ({ inspect: async () => ({ Labels: labels, Internal: true, Containers: {} }), connect: vi.fn(), disconnect: vi.fn(), remove: vi.fn() }),
      getVolume: () => ({ remove: vi.fn() }),
    };
    let queryStarted!: () => void;
    const querySeen = new Promise<void>((resolve) => { queryStarted = resolve; });
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("/api/v1/query")) {
        queryStarted();
        return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetch);
    const runScript = vi.fn();
    const manager = new ObservationManager(
      docker as never,
      { runScript } as never,
      { trainingSession: { findUnique: async () => ({ status: "RUNNING", expiresAt: null, readyAt: new Date(now), runtimeHandle: {}, scenario: { slug: "redial-storm" } }) }, sessionEvent: { findMany: async () => [] } } as never,
      resolve(process.cwd(), "../../deploy/observability/profiles"),
      new Set(["redial-storm"]),
      "https://training.example",
    );
    try {
      const reconciliation = manager.reconcile();
      await querySeen;
      await manager.stop(id);
      await reconciliation;
      expect(runScript).not.toHaveBeenCalled();
      expect(manager.status(id)).toBeNull();
      expect(manager.health().activeSessions).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function rolesForTest() { return ["metrics", "logs", "grafana"] as const; }
