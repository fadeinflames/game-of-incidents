import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { loadScenarioFolder, toImportRecord } from "@wom/scenario";
import { upsertImportRecord } from "@wom/db/import";
import { FakeRuntimeProvider } from "@wom/runtime";
import { SessionService } from "../../src/sessions";
import { historyBatch, readProfile } from "../../src/telemetry";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const dir = root + "deploy/observability/";
const slugs = readFileSync(dir + "compose.yml", "utf8").match(/&profiles "([^"]+)"/)![1]!.split(",");
const zone = toImportRecord(loadScenarioFolder(root + "scenarios/zone-isolation"));

describe("public training profiles", () => {
  it.each(slugs)("loads a matching dashboard, prelude and probe for %s", async (slug) => {
    expect(loadScenarioFolder(root + "scenarios/" + slug).meta.slug).toBe(slug);
    const { dashboard, history, probe } = await readProfile(dir + "profiles", slug);
    const batch = historyBatch(history, Date.now());
    const names = new Set(batch.metrics.map(s => s.metric.__name__));
    expect(dashboard.uid).toBe("incident");
    expect(dashboard.time).toEqual({ from: expect.stringMatching(/^now-\d+[mh]$/), to: "now" });
    expect(batch.logs.length).toBeGreaterThan(0);
    expect(history.series.find(s => s.metric === "wom_incident_healthy")?.points.at(-1)?.[1]).toBe(0);
    expect(probe).toContain("wom_incident_healthy");
    const panels = dashboard.panels as { datasource: { uid: string }; targets: { expr: string }[] }[];
    expect(new Set(panels.map(p => p.datasource.uid))).toEqual(new Set(["metrics", "logs"]));
    for (const panel of panels) {
      if (panel.datasource.uid !== "metrics") continue;
      for (const { expr } of panel.targets) {
        const name = expr.match(/^[a-zA-Z_:][\w:]*/)?.[0];
        expect(names, expr).toContain(name);
        expect(probe).toContain(name);
      }
    }
  });

  it("blocks imported Mesh records before writing to the catalog", async () => {
    const upsert = vi.fn();
    await expect(upsertImportRecord({ scenario: { upsert } } as never, zone)).rejects.toThrow("Chaos Mesh");
    expect(upsert).not.toHaveBeenCalled();
  });

  function admission(source: string | null, authorId: string | null, enabled: boolean) {
    const create = vi.fn();
    const tx = {
      $executeRaw: vi.fn(),
      trainingSession: { count: vi.fn(async ({ where }) => where.scenario ? 2 : 0), create },
    };
    const db = {
      scenario: { findUnique: async () => ({ ...zone, isPublished: true, source, authorId }) },
      $transaction: vi.fn(async fn => fn(tx)),
    };
    const svc = new SessionService(db as never, new FakeRuntimeProvider(), {
      maxSessionsPerUser: 1, maxSessionsGlobal: 4, maxObservabilitySessions: 2,
      observedSlugs: new Set(slugs), chaosSlugs: new Set(enabled ? [zone.slug] : []),
      breakTimeoutMs: 1000, graderTimeoutMs: 1000, defaultTtlMin: 45,
    });
    return { svc, tx, db };
  }

  it.each([[null, null, true], ["seed", "user", true], ["seed", null, false]] as const)(
    "refuses untrusted or disabled Mesh (%s, %s, %s)", async (source, author, enabled) => {
      const { svc, db } = admission(source, author, enabled);
      await expect(svc.create("user", "case")).rejects.toThrow("нет живого стенда");
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );

  it("applies the Grafana cap under the session admission lock for trusted cases", async () => {
    const { svc, tx } = admission("seed", null, true);
    await expect(svc.create("user", "case")).rejects.toThrow("стенды с Grafana заняты");
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.trainingSession.create).not.toHaveBeenCalled();
  });

  it("reports live Grafana occupancy without returning scenario details", async () => {
    const count = vi.fn(async ({ where }: { where: Record<string, unknown> }) => where.scenario ? 2 : where.provider ? 1 : 3);
    const db = { trainingSession: { count, findFirst: vi.fn(async () => null) } };
    const svc = new SessionService(db as never, new FakeRuntimeProvider(), {
      maxSessionsPerUser: 1, maxSessionsGlobal: 4, maxK8sSessions: 3,
      observedSlugs: new Set(["blind-monitoring", "silent-pager"]), maxObservabilitySessions: 2,
      breakTimeoutMs: 1000, graderTimeoutMs: 1000, defaultTtlMin: 45,
    });
    await expect(svc.capacity()).resolves.toEqual({
      all: { active: 3, max: 4, etaMin: null },
      kubernetes: { active: 1, max: 3, etaMin: null },
      grafana: { active: 2, max: 2 },
    });
    expect(count).toHaveBeenCalledTimes(3);
    expect(count.mock.calls[2]![0].where).toMatchObject({ scenario: { slug: { in: ["blind-monitoring", "silent-pager"] } } });
  });
});
