import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

type Run = typeof import("./submissions").runWithLogTail;
type Build = { dockerSocket: string; tag: string; context: string; timeoutMs: number; tailBytes: number; signal?: AbortSignal };
const BUILDER_SOCKET = "/run/wom-builder/buildkitd.sock";
const BUILDER_WARMUP_MAX_MS = 90_000;
const BUILDER_WARMUP_RETRY_MS = 1_000;
const BUILDER_INSPECT_TIMEOUT_MS = 10_000;

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason ?? new Error("Operation aborted"));
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function buildProxyArgs(value: string | undefined): string[] {
  if (value === undefined || value === "") return [];
  let url: URL;
  const explicitPort = value.match(/^http:\/\/(?:\[[^\]]+\]|[^/:?#@]+):([0-9]+)\/?$/i)?.[1];
  try {
    if (/\s/.test(value)) throw new Error("whitespace");
    url = new URL(value);
  } catch {
    throw new Error("WOM_BUILD_PROXY должен быть HTTP URL вида http://host:port без авторизации и пути.");
  }
  if (
    url.protocol !== "http:" || !url.hostname || !explicitPort || url.username || url.password ||
    (url.pathname !== "" && url.pathname !== "/") || url.search || url.hash
  ) {
    throw new Error("WOM_BUILD_PROXY должен быть HTTP URL вида http://host:port без авторизации и пути.");
  }
  const port = Number(explicitPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("WOM_BUILD_PROXY должен содержать корректный порт.");
  }
  return [
    "--build-arg", `http_proxy=${value}`,
    "--build-arg", `https_proxy=${value}`,
    "--build-arg", `HTTP_PROXY=${value}`,
    "--build-arg", `HTTPS_PROXY=${value}`,
  ];
}

function isTransientConnectionFailure(log: string): boolean {
  return /connection refused|failed to connect|dial tcp|connection reset|context deadline exceeded|temporarily unavailable|no such file or directory|i\/o timeout|\bEOF\b/i.test(log);
}

// The build context belongs to the author. Keep all client state outside it and pass no application credentials.
export async function buildSubmissionImage(run: Run, build: Build, settings: NodeJS.ProcessEnv = process.env) {
  const mode = settings.SUBMISSION_BUILDER ?? (settings.NODE_ENV === "production" ? "isolated" : "local");
  if (mode !== "isolated" && mode !== "local") throw new Error("Сборка авторских образов отключена.");
  if (mode === "isolated" && build.dockerSocket === BUILDER_SOCKET) throw new Error("Для сборки нужен отдельный BuildKit.");
  const proxyArgs = mode === "isolated" ? buildProxyArgs(settings.WOM_BUILD_PROXY) : [];
  build.signal?.throwIfAborted();
  const state = mkdtempSync(path.join(os.tmpdir(), "wom-builder-"));
  const env = {
    PATH: settings.PATH, HOME: state, DOCKER_CONFIG: state,
    DOCKER_HOST: `unix://${build.dockerSocket}`,
  };
  const opts = { env, timeoutMs: build.timeoutMs, tailBytes: build.tailBytes, signal: build.signal };
  const inputs = ["--pull=false", "-t", build.tag, build.context];
  try {
    if (mode === "local") return await run("docker", ["build", ...inputs], opts);
    // Buildx can dial the worker during create, before the explicit readiness check.
    // Both commands share the cold-start budget and consume the overall build timeout.
    const onDemand = settings.WOM_BUILDKIT_ON_DEMAND === "1";
    const start = Date.now();
    const deadline = start + build.timeoutMs;
    const warmupDeadline = Math.min(deadline, start + BUILDER_WARMUP_MAX_MS);
    const create = await run("docker", ["buildx", "create", "--driver", "remote", "--name", "wom", `unix://${BUILDER_SOCKET}`], {
      ...opts, timeoutMs: onDemand ? warmupDeadline - start : Math.min(build.timeoutMs, 15_000),
    });
    build.signal?.throwIfAborted();
    if (create.timedOut || create.code !== 0) throw new Error("Отдельный сборщик авторских образов недоступен.");

    if (onDemand) {
      let ready = false;
      while (!ready) {
        build.signal?.throwIfAborted();
        const remainingWarmup = warmupDeadline - Date.now();
        if (remainingWarmup <= 0) throw new Error("Отдельный сборщик авторских образов не запустился вовремя.");
        const inspect = await run("docker", ["buildx", "inspect", "--builder", "wom", "--bootstrap", "--timeout", "8s"], {
          ...opts, timeoutMs: Math.min(remainingWarmup, BUILDER_INSPECT_TIMEOUT_MS),
        });
        build.signal?.throwIfAborted();
        if (!inspect.timedOut && inspect.code === 0) {
          ready = true;
        } else if (!inspect.timedOut && !isTransientConnectionFailure(inspect.log)) {
          throw new Error("Отдельный сборщик авторских образов не прошёл запуск.");
        } else {
          const retryIn = Math.min(BUILDER_WARMUP_RETRY_MS, warmupDeadline - Date.now());
          if (retryIn <= 0) throw new Error("Отдельный сборщик авторских образов не запустился вовремя.");
          await delay(retryIn, build.signal);
        }
      }
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) return { code: null, timedOut: true, log: "" };
    return await run("docker", ["buildx", "build", "--builder", "wom", "--load", ...proxyArgs, ...inputs], { ...opts, timeoutMs: remaining });
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}
