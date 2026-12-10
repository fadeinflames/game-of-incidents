import styles from "./scenario-cover.module.css";

const networkTopics = new Set(["network", "dns", "coredns", "ingress", "routing", "tls", "networkpolicy"]);
const computeTopics = new Set(["cpu", "memory", "jobs", "cronjob", "workers"]);

/** Covers use only the topics already visible in the catalogue. */
export function scenarioCover(tags: string[], kind: "kubernetes" | "container") {
  if (tags.includes("tutorial")) return styles.guided;
  if (tags.some((tag) => networkTopics.has(tag))) return styles.network;
  if (kind === "container" || tags.some((tag) => computeTopics.has(tag))) return styles.host;
  return styles.cluster;
}
