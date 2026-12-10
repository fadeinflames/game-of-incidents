import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { PrismaClient } from "@wom/db";
import type { DockerRuntimeProvider, RuntimeProvider, SandboxHandle } from "@wom/runtime";
import { logger } from "./logger";
import {
  counterBases,
  historyBatch,
  joinCounters,
  probeBatch,
  readProfile,
  transitions,
  writeBatch,
  type Incident,
  type Profile,
  type Signals,
} from "./telemetry";

const OWNER = "wom.training-observability";
const SESSION = "wom.observation-id";
const roles = ["metrics", "logs", "grafana"] as const;
type Role = (typeof roles)[number];
type Endpoints = Record<Role, string>;
type Active = { abort: AbortController; urls: Endpoints; seen: Map<string, number> };
const images = {
  grafana: "grafana/grafana:13.4.0",
  metrics: "victoriametrics/victoria-metrics:v1.158.0",
  logs: "grafana/loki:3.7.11",
};
const limits = { grafana: 384, logs: 256, metrics: 192 };
const grafanaData = "/tmp/wom-grafana";
const valid = (id: string) => /^c[a-z0-9]{24}$/.test(id);
const netName = (id: string) => `wom-obs-${id}`;
const tag = (id: string, role: Role) => `${netName(id)}-${role}`;
const mount = (id: string) => `/grafana/${id}`;
const ports = { grafana: 3000, metrics: 8428, logs: 3100 };
const absent = (e: unknown) => (e as { statusCode?: number }).statusCode === 404;
type Engine = DockerRuntimeProvider["docker"];
const exemplarsPath = "/api/datasources/uid/metrics/resources/api/v1/query_exemplars";
const grafanaMetadata = new Set([
  "/apis/discovery/v1alpha2/manifests",
  "/api/prometheus/grafana/api/v1/rules",
  "/api/datasources/correlations",
]);

export function allowedGrafanaRequest(method: string, path: string) {
  if (!path.startsWith("/") || path.includes("//") || path.includes("\\") || path.includes("%") || path.split("/").some((x) => x === "." || x === ".."))
    return false;
  if (method === "POST") return ["/api/ds/query", "/api/frontend-metrics", "/ofrep/v1/evaluate/flags", exemplarsPath].includes(path);
  if (method !== "GET" && method !== "HEAD") return false;
  if (grafanaMetadata.has(path)) return true;
  // No login, write APIs, admin API or generic upstream proxy. Only query metadata is needed by Explore.
  if (/^\/api\/datasources\/(?:proxy\/|uid\/[^/]+\/resources\/)/.test(path)) {
    return /^\/api\/datasources\/(?:proxy\/uid\/|uid\/)(?:metrics|logs)\/(?:resources\/)?(?:loki\/)?api\/v1\/(?:labels|label\/[^/]+\/values|series|metadata|query|query_range|query_exemplars|rules|status\/buildinfo|detected_fields|index\/stats)$/.test(
      path,
    );
  }
  if (path === "/" || /^\/(?:d|d-solo|dashboards|explore|public)(?:\/|$)/.test(path)) return true;
  if (/^\/apis\/(?:dashboard|folder|preferences)\.grafana\.app(?:\/|$)/.test(path)) return true;
  return /^\/api\/(?:health|frontend\/settings|user(?:\/(?:orgs|preferences|stars))?|org|search|folders|annotations|dashboards\/(?:home|uid\/incident)|datasources(?:\/uid\/(?:metrics|logs))?|plugins(?:\/[\w-]+\/settings)?|access-control\/user\/permissions)$/.test(path);
}

export class ObservationManager {
  private active = new Map<string, Active>();
  private creating = new Set<string>();
  private cleaning = new Map<string, Promise<void>>();
  private self = hostname();
  private busy = false;

  constructor(
    private docker: Engine,
    private runtime: RuntimeProvider,
    private db: PrismaClient,
    private root: string,
    private slugs: Set<string>,
    private origin: string,
  ) {
    if (new URL(origin).origin !== origin || !/^https?:\/\//.test(origin)) throw new Error("Invalid WOM_OBSERVABILITY_ORIGIN");
  }

  private async connect(id: string) {
    const net = this.docker.getNetwork(netName(id));
    const details = await net.inspect();
    if (details.Labels?.[OWNER] !== "1" || details.Labels?.[SESSION] !== id || !details.Internal)
      throw new Error("Not a training network");
    const self = (await this.docker.getContainer(this.self).inspect()).Id;
    if (!details.Containers?.[self]) await net.connect({ Container: self });
  }

  private async endpoints(id: string) {
    const urls = {} as Endpoints;
    for (const role of roles) {
      const info = await this.docker.getContainer(tag(id, role)).inspect();
      const ip = info.NetworkSettings.Networks[netName(id)]?.IPAddress;
      if (!ip || !info.State.Running || info.Config.Labels[SESSION] !== id || info.Config.Labels[OWNER] !== "1")
        throw new Error("Training service unavailable");
      urls[role] = `http://${ip}:${ports[role]}`;
    }
    urls.grafana += mount(id);
    return urls;
  }

  private async createStack(id: string, password: string, signal: AbortSignal) {
    const labels = { [OWNER]: "1", [SESSION]: id };
    await this.docker.createNetwork({ Name: netName(id), Internal: true, Labels: labels });
    await this.connect(id);
    for (const role of roles) {
      signal.throwIfAborted();
      const config =
        role === "grafana"
          ? {
              Env: [
                `GF_SERVER_ROOT_URL=${this.origin}${mount(id)}/`,
                `GF_PATHS_DATA=${grafanaData}`,
                "GF_SERVER_SERVE_FROM_SUB_PATH=true",
                "GF_AUTH_ANONYMOUS_ENABLED=true",
                "GF_AUTH_ANONYMOUS_ORG_ROLE=Viewer",
                "GF_USERS_VIEWERS_CAN_EDIT=true",
                "GF_AUTH_DISABLE_LOGIN_FORM=true",
                "GF_USERS_ALLOW_SIGN_UP=false",
                "GF_USERS_ALLOW_ORG_CREATE=false",
                "GF_SECURITY_ADMIN_PASSWORD=" + password,
                "GF_ANALYTICS_REPORTING_ENABLED=false",
                "GF_ANALYTICS_CHECK_FOR_UPDATES=false",
                "GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false",
                "GF_PLUGINS_PREINSTALL_DISABLED=true",
                "GF_LIVE_MAX_CONNECTIONS=0",
                "GF_LOG_LEVEL=warn",
              ],
            }
          : role === "metrics"
            ? {
                Cmd: [
                  "-storageDataPath=/storage",
                  "-memory.allowedBytes=48MiB",
                  "-search.maxConcurrentRequests=4",
                  "-search.maxQueryDuration=10s",
                  "-search.latencyOffset=0s",
                  "-search.disableCache",
                  "-storage.minFreeDiskSpaceBytes=8MiB",
                ],
              }
            : {
                Cmd: [
                  "-config.file=/etc/loki/local-config.yaml",
                  "-auth.enabled=false",
                  "-reporting.enabled=false",
                  "-ingester.min-ready-duration=0s",
                  "-querier.max-concurrent=2",
                  "-querier.query-timeout=10s",
                ],
              };
      const ctr = await this.docker.createContainer({
        name: tag(id, role),
        Image: images[role],
        Labels: labels,
        ...config,
        HostConfig: {
          NetworkMode: netName(id),
          // Grafana initializes SQLite on every attempt. Keep the database in the container's memory budget.
          ...(role === "grafana" && { Tmpfs: { [grafanaData]: "rw,nosuid,nodev,noexec,size=64m,mode=1777" } }),
          Memory: limits[role] * 1024 ** 2,
          NanoCpus: 650_000_000,
          PidsLimit: 160,
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges:true"],
          LogConfig: { Type: "local", Config: { "max-size": "2m", "max-file": "2" } },
        },
      });
      await ctr.start();
    }
    return this.endpoints(id);
  }

  private async initialize(urls: Endpoints, password: string, profile: Profile, signal: AbortSignal) {
    await Promise.all(
      [urls.grafana + "/api/health", urls.metrics + "/health", urls.logs + "/ready"].map(async (url) => {
        const deadline = performance.now() + 90_000;
        while (performance.now() < deadline) {
          signal.throwIfAborted();
          const r = await fetch(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
            redirect: "error",
          }).catch(() => null);
          await r?.body?.cancel();
          if (r?.ok) return;
          await sleep(600, undefined, { signal });
        }
        throw new Error(`Training service not ready: ${new URL(url).port}`);
      }),
    );
    const post = async (path: string, body: unknown) => {
      const r = await fetch(urls.grafana + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Basic " + Buffer.from("admin:" + password).toString("base64"),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      await r.body?.cancel();
      if (!r.ok) throw new Error(`Grafana provision ${path}: ${r.status}`);
    };
    for (const uid of ["metrics", "logs"] as const) {
      const type = uid === "metrics" ? "prometheus" : "loki";
      await post("/api/datasources", {
        uid,
        name: uid === "metrics" ? "Prometheus" : "Loki",
        type,
        url: urls[uid],
        access: "proxy",
        isDefault: uid === "metrics",
        jsonData: { timeInterval: "10s", httpMethod: "POST" },
      });
    }
    await post("/api/dashboards/db", { dashboard: { ...profile.dashboard, uid: "incident", id: null }, overwrite: true });
  }

  async start(id: string, handle: SandboxHandle, signal: AbortSignal) {
    const row = await this.db.trainingSession.findUnique({ where: { id }, select: { scenario: { select: { slug: true } } } });
    const slug = row?.scenario.slug;
    if (!slug || !this.slugs.has(slug)) return;
    if (!valid(id)) throw new Error("Invalid observation id");
    this.creating.add(id);
    try {
      const profile = await readProfile(this.root, slug);
      const password = randomBytes(32).toString("hex");
      const urls = await this.createStack(id, password, signal);
      await this.initialize(urls, password, profile, signal);
      const since = Date.now();
      await writeBatch(historyBatch(profile.history, since), urls, signal);
      if (profile.history.alert) await this.incident(id, { state: "firing", title: profile.history.alert });
      signal.throwIfAborted();
      this.watch(id, handle, urls, profile, since);
    } finally {
      this.creating.delete(id);
    }
  }

  private async incident(sessionId: string, payload: Incident) {
    try {
      await this.db.sessionEvent.create({ data: { sessionId, kind: "incident", payload } });
    } catch {
      logger.warn({ sessionId }, "could not record incident transition");
    }
  }

  private watch(id: string, handle: SandboxHandle, urls: Endpoints, profile: Profile, since: number, previous?: Signals) {
    const entry: Active = { abort: new AbortController(), urls, seen: new Map() };
    let signals = previous ?? { healthy: false, alternate: false };
    let counters = counterBases(profile.history);
    this.active.set(id, entry);
    const signal = entry.abort.signal;
    const poll = async () => {
      try {
        const sample = await this.runtime.runScript(handle, profile.probe, { user: "root", timeoutMs: 22_000, signal });
        signal.throwIfAborted();
        if (sample.exitCode !== 0 || sample.timedOut || sample.outputTooLarge) throw new Error("Probe failed");
        const seen = new Map(entry.seen);
        const now = Date.now();
        const batch = probeBatch(sample.stdout, now, seen, since);
        if (!batch.metrics.length) throw new Error("Probe returned no metrics");
        const nextCounters = new Map(counters);
        joinCounters(batch, nextCounters);
        const { next, events } = transitions(profile.history, batch, signals);
        for (const event of events) batch.logs.push({ source: "alerts", ts: now, line: JSON.stringify(event) });
        await writeBatch(batch, urls, signal);
        signal.throwIfAborted();
        signals = next;
        counters = nextCounters;
        entry.seen = seen;
        for (const event of events) await this.incident(id, event);
      } catch {
        if (!signal.aborted) logger.warn({ sessionId: id }, "training telemetry sample missed");
      } finally {
        if (!signal.aborted) setTimeout(() => void poll(), 10_000).unref();
      }
    };
    void poll();
  }

  stop(id: string) {
    this.active.get(id)?.abort.abort();
    this.active.delete(id);
    if (!valid(id) || this.creating.has(id)) return Promise.resolve();
    const pending = this.cleaning.get(id);
    if (pending) return pending;
    const cleanup = this.remove(id)
      .catch(() => logger.warn({ sessionId: id }, "training stack cleanup will retry"))
      .finally(() => this.cleaning.delete(id));
    this.cleaning.set(id, cleanup);
    return cleanup;
  }

  private async remove(id: string) {
    const containers = await this.docker.listContainers({ all: true, filters: { label: [OWNER + "=1", SESSION + "=" + id] } });
    await Promise.all(
      containers.map((c) =>
        this.docker
          .getContainer(c.Id)
          .remove({ force: true, v: true })
          .catch((e) => {
            if (!absent(e)) throw e;
          }),
      ),
    );
    const net = this.docker.getNetwork(netName(id));
    try {
      const info = await net.inspect();
      if (info.Labels?.[OWNER] !== "1" || info.Labels?.[SESSION] !== id) return;
      const self = (await this.docker.getContainer(this.self).inspect()).Id;
      if (info.Containers?.[self]) await net.disconnect({ Container: self, Force: true });
      await net.remove();
    } catch (e) {
      if (!absent(e)) throw e;
    }
  }

  // Re-adopt surviving stacks on process restart and reap orphans after interrupted provisioning.
  async reconcile() {
    if (this.busy) return;
    this.busy = true;
    try {
      const filters = { label: [OWNER + "=1"] };
      const [nets, containers] = await Promise.all([
        this.docker.listNetworks({ filters }),
        this.docker.listContainers({ all: true, filters }),
      ]);
      const ids = new Set([...nets, ...containers].map((resource) => resource.Labels?.[SESSION]));
      for (const id of ids) {
        if (!id || !valid(id) || this.creating.has(id) || this.cleaning.has(id)) continue;
        const row = await this.db.trainingSession.findUnique({
          where: { id },
          select: {
            status: true,
            expiresAt: true,
            readyAt: true,
            runtimeHandle: true,
            scenario: { select: { slug: true } },
          },
        });
        if (
          !row ||
          !this.slugs.has(row.scenario.slug) ||
          !["RUNNING", "CHECKING", "PROVISIONING"].includes(row.status) ||
          (row.expiresAt && row.expiresAt <= new Date())
        ) {
          await this.stop(id);
          continue;
        }
        if (!this.active.has(id) && row.runtimeHandle && row.readyAt && row.status !== "PROVISIONING") {
          try {
            await this.connect(id);
            const [urls, profile] = await Promise.all([this.endpoints(id), readProfile(this.root, row.scenario.slug)]);
            const past = await this.db.sessionEvent.findMany({
              where: { sessionId: id, kind: "incident" },
              orderBy: { createdAt: "asc" },
              select: { payload: true },
            });
            const previous = { healthy: false, alternate: false };
            for (const event of past) {
              const payload = event.payload as Incident | null;
              if (payload?.state === "route") previous.alternate = payload.title === profile.history.route?.on;
              else if (payload) previous.healthy = payload.state === "resolved";
            }
            if (!this.cleaning.has(id))
              this.watch(id, row.runtimeHandle as unknown as SandboxHandle, urls, profile, row.readyAt.getTime(), previous);
          } catch {
            logger.warn({ sessionId: id }, "training monitoring recovery failed");
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }

  async proxy(req: IncomingMessage, res: ServerResponse, url: URL) {
    const match = /^\/grafana\/(c[a-z0-9]{24})(\/.*)$/.exec(url.pathname);
    const deny = () => {
      res.writeHead(404, { "cache-control": "no-store" });
      res.end();
    };
    const uid = req.headers["x-wom-user-id"];
    if (!match || typeof uid !== "string" || !allowedGrafanaRequest(req.method ?? "", match[2]!)) return deny();
    const id = match[1]!;
    const entry = this.active.get(id);
    if (!entry) return deny();
    const row = await this.db.trainingSession.findFirst({
      where: { id, userId: uid, status: { in: ["RUNNING", "CHECKING"] }, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!row || entry.abort.signal.aborted) return deny();
    const headers = new Headers();
    for (const key of ["accept", "content-type", "range"]) {
      const value = req.headers[key];
      if (typeof value === "string") headers.set(key, value);
    }
    const chunks: Buffer[] = [];
    if (req.method === "POST") {
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 2 * 1024 * 1024) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(part);
      }
    }
    // Explore probes exemplars on opening a Prometheus source. These profiles contain only ordinary samples.
    if (match[2] === exemplarsPath) {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ status: "success", data: [] }));
      return;
    }
    const r = await fetch(entry.urls.grafana + match[2] + url.search, {
      method: req.method,
      headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      redirect: "manual",
      signal: AbortSignal.any([entry.abort.signal, AbortSignal.timeout(30_000)]),
    });
    res.setHeader("cache-control", "no-store");
    for (const key of [
      "content-type",
      "content-range",
      "accept-ranges",
      "x-content-type-options",
      "x-frame-options",
      "content-security-policy",
    ]) {
      const value = r.headers.get(key);
      if (value) res.setHeader(key, value);
    }
    const location = r.headers.get("location");
    if (location) {
      const dst = new URL(location, this.origin);
      if (dst.origin !== this.origin || !dst.pathname.startsWith(mount(id) + "/")) {
        await r.body?.cancel();
        return deny();
      }
      res.setHeader("location", dst.pathname + dst.search);
    }
    res.writeHead(r.status);
    if (r.body) await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), res);
    else res.end();
  }
}
