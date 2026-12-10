import { statSync } from "node:fs";
import path from "node:path";

export type ScenarioSource = { dir: string; allowEmpty: boolean };

export function resolveScenarioSource(repoRoot: string, configuredDir?: string, allowEmpty = false): ScenarioSource {
  const dir = path.resolve(repoRoot, configuredDir?.trim() || "scenarios");
  let directory = false;
  try {
    directory = statSync(/* turbopackIgnore: true */ dir).isDirectory();
  } catch {}
  if (!directory) throw new Error(`scenario directory does not exist or is not a directory: ${dir}`);
  return { dir, allowEmpty };
}

/** Both the catalogue seed and the orchestrator need the runner image and an allowed scenario. */
export function enabledChaosSlugs(env: NodeJS.ProcessEnv): Set<string> {
  if (!env.WOM_CHAOS_RUNNER_IMAGE?.trim()) return new Set();
  const list = env.WOM_CHAOS_MESH_SLUGS ?? env.WOM_OBSERVABILITY_SLUGS ?? "";
  return new Set(list.split(",").map((slug) => slug.trim()).filter(Boolean));
}
