import { describe, expect, it, vi } from "vitest";
import { allowedGrafanaRequest, ObservationManager } from "../../src/observability";
import {
  counterBases,
  historyBatch,
  joinCounters,
  probeBatch,
  readProfile,
  transitions,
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
    const disconnect = vi.fn();
    const docker = {
      listNetworks: vi.fn(async () => [{ Labels: labels }]).mockResolvedValueOnce([]),
      listContainers: vi.fn(async () => [{ Id: "logs", Labels: labels }]),
      getContainer: (name: string) => (name === "logs" ? { remove } : { inspect: async () => ({ Id: "self" }) }),
      getNetwork: () => ({ inspect: async () => ({ Labels: labels, Containers: { self: {} } }), disconnect, remove: removeNet }),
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
});
