import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildSubmissionImage } from "../../src/submission-build";
import type { runWithLogTail } from "../../src/submissions";

const build = { dockerSocket: "/runtime.sock", tag: "wom-sub:123", context: "/scenario/image", timeoutMs: 20000, tailBytes: 512 };
const success = { code: 0, timedOut: false, log: "" };

describe("submission build boundary", () => {
  it("uses a separate BuildKit worker in production and loads only the tagged output", async () => {
    const run = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    await buildSubmissionImage(run, build, { NODE_ENV: "production", INTERNAL_TOKEN: "private", DATABASE_URL: "private" });
    expect(run.mock.calls.map(([, args]) => args)).toEqual([
      ["buildx", "create", "--driver", "remote", "--name", "wom", "unix:///run/wom-builder/buildkitd.sock"],
      ["buildx", "build", "--builder", "wom", "--load", "--pull=false", "-t", build.tag, build.context],
    ]);
    const env = run.mock.calls[1][2].env!;
    expect(env.DOCKER_HOST).toBe("unix:///runtime.sock");
    expect(JSON.stringify(env)).not.toContain("private");
    expect(existsSync(env.DOCKER_CONFIG!)).toBe(false);
  });

  it("passes the configured proxy as build args only in isolated mode", async () => {
    const run = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    const proxy = "http://proxy.example:3128";
    await buildSubmissionImage(run, build, { SUBMISSION_BUILDER: "isolated", WOM_BUILD_PROXY: proxy, API_KEY: "private" });
    expect(run.mock.calls[1][1]).toEqual([
      "buildx", "build", "--builder", "wom", "--load",
      "--build-arg", `http_proxy=${proxy}`,
      "--build-arg", `https_proxy=${proxy}`,
      "--build-arg", `HTTP_PROXY=${proxy}`,
      "--build-arg", `HTTPS_PROXY=${proxy}`,
      "--pull=false", "-t", build.tag, build.context,
    ]);
    expect(run.mock.calls[1][2].env).not.toHaveProperty("http_proxy");
    expect(run.mock.calls[1][2].env).not.toHaveProperty("WOM_BUILD_PROXY");

    const local = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    await buildSubmissionImage(local, build, { SUBMISSION_BUILDER: "local", WOM_BUILD_PROXY: proxy });
    expect(local.mock.calls[0][1]).toEqual(["build", "--pull=false", "-t", build.tag, build.context]);

    const defaultPort = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    await buildSubmissionImage(defaultPort, build, { SUBMISSION_BUILDER: "isolated", WOM_BUILD_PROXY: "http://proxy.example:80" });
    expect(defaultPort.mock.calls[1][1]).toContain("http_proxy=http://proxy.example:80");
  });

  it.each([
    "https://proxy.example:3128",
    "http://user:pass@proxy.example:3128",
    "http://proxy.example",
    "http://proxy.example:3128/path",
    "http://proxy.example:99999",
  ])("rejects unsafe proxy configuration %s before starting a builder", async (proxy) => {
    const run = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    await expect(buildSubmissionImage(run, build, { SUBMISSION_BUILDER: "isolated", WOM_BUILD_PROXY: proxy })).rejects.toThrow("WOM_BUILD_PROXY");
    expect(run).not.toHaveBeenCalled();
  });

  it("warms an on-demand builder before building and retries a transient startup failure", async () => {
    const run = vi.fn<typeof runWithLogTail>()
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce({ code: 1, timedOut: false, log: "dial tcp 10.0.0.3:1234: connect: connection refused" })
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce(success);
    await buildSubmissionImage(run, build, { SUBMISSION_BUILDER: "isolated", WOM_BUILDKIT_ON_DEMAND: "1" });
    expect(run.mock.calls.map(([, args]) => args.slice(0, 4))).toEqual([
      ["buildx", "create", "--driver", "remote"],
      ["buildx", "inspect", "--builder", "wom"],
      ["buildx", "inspect", "--builder", "wom"],
      ["buildx", "build", "--builder", "wom"],
    ]);
    expect(run.mock.calls[1][2].timeoutMs).toBeLessThanOrEqual(20_000);
    expect(run.mock.calls[3][2].timeoutMs).toBeLessThanOrEqual(build.timeoutMs);
  });

  it("includes the first remote create call in the same cold-start budget as inspect", async () => {
    const run = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    const settings = { SUBMISSION_BUILDER: "isolated", WOM_BUILDKIT_ON_DEMAND: "1" };
    await buildSubmissionImage(run, { ...build, timeoutMs: 180_000 }, settings);
    expect(run.mock.calls[0][2].timeoutMs).toBe(90_000);
    run.mockClear();
    await buildSubmissionImage(run, build, settings);
    expect(run.mock.calls[0][2].timeoutMs).toBe(build.timeoutMs);
  });

  it("does not warm up by default and fails closed on non-transient warmup errors", async () => {
    const defaultRun = vi.fn<typeof runWithLogTail>().mockResolvedValue(success);
    await buildSubmissionImage(defaultRun, build, { SUBMISSION_BUILDER: "isolated" });
    expect(defaultRun).toHaveBeenCalledTimes(2);
    expect(defaultRun.mock.calls[0][2].timeoutMs).toBe(15_000);

    const failingRun = vi.fn<typeof runWithLogTail>()
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce({ code: 1, timedOut: false, log: "builder not found" });
    await expect(buildSubmissionImage(failingRun, build, { SUBMISSION_BUILDER: "isolated", WOM_BUILDKIT_ON_DEMAND: "1" })).rejects.toThrow("не прошёл запуск");
    expect(failingRun).toHaveBeenCalledTimes(2);
  });

  it("stops after cancellation during warmup without starting the build", async () => {
    const controller = new AbortController();
    const run = vi.fn<typeof runWithLogTail>()
      .mockResolvedValueOnce(success)
      .mockImplementationOnce(async () => { controller.abort(); return success; });
    await expect(buildSubmissionImage(run, { ...build, signal: controller.signal }, {
      SUBMISSION_BUILDER: "isolated", WOM_BUILDKIT_ON_DEMAND: "1",
    })).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not fall back when the worker fails, times out or is cancelled", async () => {
    for (const result of [{ ...success, code: 1 }, { ...success, timedOut: true }]) {
      const run = vi.fn<typeof runWithLogTail>().mockResolvedValue(result);
      await expect(buildSubmissionImage(run, build, { NODE_ENV: "production" })).rejects.toThrow("сборщик");
      expect(run).toHaveBeenCalledTimes(1);
    }
    const controller = new AbortController();
    const run = vi.fn<typeof runWithLogTail>().mockImplementation(async () => { controller.abort(); return success; });
    await expect(buildSubmissionImage(run, { ...build, signal: controller.signal }, { SUBMISSION_BUILDER: "isolated" })).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
