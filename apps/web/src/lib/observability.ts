import "server-only";

/** Server-only allowlist for scenarios whose live environments expose Grafana. */
export function isObservabilityScenario(slug: string): boolean {
  const allowed = (process.env.WOM_OBSERVABILITY_SLUGS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.includes(slug);
}
