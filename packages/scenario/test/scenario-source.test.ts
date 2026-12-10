import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enabledChaosSlugs, resolveScenarioSource } from "../src/scenario-source";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "wom-scenario-source-"));
  mkdirSync(path.join(root, "scenarios"));
  mkdirSync(path.join(root, "scenarios-private"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("resolveScenarioSource", () => {
  it("uses the public catalog by default and protects an empty default directory from unpublishing everything", () => {
    expect(resolveScenarioSource(root)).toEqual({ dir: path.join(root, "scenarios"), allowEmpty: false });
  });

  it("allows an explicitly configured empty instance catalog", () => {
    expect(resolveScenarioSource(root, "scenarios-private", true)).toEqual({ dir: path.join(root, "scenarios-private"), allowEmpty: true });
  });

  it("accepts the absolute mount path used inside the one-off orchestrator container", () => {
    const mounted = path.join(root, "mounted");
    mkdirSync(mounted);
    expect(resolveScenarioSource(root, mounted, true).dir).toBe(mounted);
  });

  it("fails before the database is touched when the selected directory is missing", () => {
    expect(() => resolveScenarioSource(root, "missing", true)).toThrow(/scenario directory does not exist/);
  });

  it("rejects a regular file instead of a scenario directory", () => {
    writeFileSync(path.join(root, "not-a-directory"), "x");
    expect(() => resolveScenarioSource(root, "not-a-directory", true)).toThrow(/scenario directory does not exist/);
  });
});

describe("enabledChaosSlugs", () => {
  const runner = { WOM_CHAOS_RUNNER_IMAGE: "runner:dev" };
  const profiles = { WOM_OBSERVABILITY_SLUGS: "metrics, zone-isolation" };

  it("requires a runner and an allowed scenario", () => {
    expect(enabledChaosSlugs(profiles).size).toBe(0);
    expect(enabledChaosSlugs(runner).size).toBe(0);
    expect(enabledChaosSlugs({ ...profiles, WOM_CHAOS_RUNNER_IMAGE: " " }).size).toBe(0);
  });

  it("uses the observability list only when the Mesh list is unset", () => {
    expect([...enabledChaosSlugs({ ...runner, ...profiles })]).toEqual(["metrics", "zone-isolation"]);
    expect([...enabledChaosSlugs({ ...runner, ...profiles, WOM_CHAOS_MESH_SLUGS: " zone-isolation, " })]).toEqual(["zone-isolation"]);
    expect(enabledChaosSlugs({ ...runner, ...profiles, WOM_CHAOS_MESH_SLUGS: "" }).size).toBe(0);
  });
});
