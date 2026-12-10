import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
const db = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/lib/auth", () => auth);
vi.mock("@wom/db", () => ({ prisma: { trainingSession: { findFirst: db.findFirst } } }));

import { GET, HEAD, POST } from "@/app/grafana/[id]/[[...path]]/route";

const id = "c123456789012345678901234";
const context = (path?: string[]) => ({ params: Promise.resolve({ id, path }) });
const activeSession = (over: Record<string, unknown> = {}) => ({
  status: "RUNNING",
  expiresAt: new Date(Date.now() + 60_000),
  scenario: { slug: "case-a" },
  ...over,
});

function request(path = `/grafana/${id}/`, init: RequestInit = {}) {
  return new Request(`http://web.test${path}`, {
    ...init,
    headers: { host: "web.test", ...(init.headers as Record<string, string> | undefined) },
  });
}

describe("Grafana session proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "case-a, case-b");
    vi.stubEnv("ORCHESTRATOR_URL", "http://orchestrator.internal:3080");
    vi.stubEnv("INTERNAL_TOKEN", "server-secret");
    auth.getCurrentUser.mockResolvedValue({ id: "u1", username: "alice", email: null, role: "user" });
    db.findFirst.mockResolvedValue(activeSession());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("grafana", { status: 200, headers: { "content-type": "text/html", "content-length": "999", "x-internal-debug": "hidden" } })));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("proxies only the owner's active, allowlisted session with the original path and query", async () => {
    const req = request(`/grafana/${id}/d/incident/incident?from=now-2h&to=now`, {
      headers: { accept: "text/html", cookie: "wom_session=client", authorization: "Bearer client", "x-evil": "drop" },
    });
    const res = await GET(req, context(["d", "incident", "incident"]));

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("grafana");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.headers.get("x-internal-debug")).toBeNull();
    expect(db.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id, userId: "u1" },
      select: expect.objectContaining({ scenario: { select: { slug: true } } }),
    }));
    const [target, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(target)).toBe(`http://orchestrator.internal:3080/grafana/${id}/d/incident/incident?from=now-2h&to=now`);
    const headers = new Headers(init?.headers);
    expect(headers.get("x-internal-token")).toBe("server-secret");
    expect(headers.get("x-wom-user-id")).toBe("u1");
    expect(headers.get("accept")).toBe("text/html");
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("x-evil")).toBe(false);
    expect(init?.redirect).toBe("manual");
    expect(init?.cache).toBe("no-store");
  });

  it("requires authentication and hides sessions the user does not own", async () => {
    auth.getCurrentUser.mockResolvedValueOnce(null);
    expect((await GET(request(), context())).status).toBe(401);
    expect(db.findFirst).not.toHaveBeenCalled();

    db.findFirst.mockResolvedValueOnce(null);
    expect((await GET(request(), context())).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses disabled slugs, finished or expired sessions", async () => {
    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "");
    expect((await GET(request(), context())).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();

    vi.stubEnv("WOM_OBSERVABILITY_SLUGS", "case-a");
    db.findFirst.mockResolvedValueOnce(activeSession({ status: "FINISHED" }));
    expect((await GET(request(), context())).status).toBe(404);
    db.findFirst.mockResolvedValueOnce(activeSession({ status: "CHECKING" }));
    expect((await GET(request(), context())).status).toBe(200);
    db.findFirst.mockResolvedValueOnce(activeSession({ expiresAt: new Date(Date.now() - 1) }));
    expect((await GET(request(), context())).status).toBe(404);
  });

  it("checks CSRF for POST and only implements GET, HEAD and POST", async () => {
    const foreign = request(`/grafana/${id}/api/ds/query`, {
      method: "POST",
      headers: { origin: "https://elsewhere.test", "content-type": "application/json" },
      body: "{}",
    });
    const res = await POST(foreign, context(["api", "ds", "query"]));
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 200 }));
    expect((await HEAD(request(`/grafana/${id}/`, { method: "HEAD" }), context())).status).toBe(200);
    expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe("HEAD");
  });

  it("forwards a same-origin Grafana POST body", async () => {
    const req = request(`/grafana/${id}/api/ds/query`, {
      method: "POST",
      headers: { origin: "http://web.test", "content-type": "application/json", cookie: "wom_session=client" },
      body: '{"queries":[]}',
    });
    const res = await POST(req, context(["api", "ds", "query"]));
    expect(res.status).toBe(200);
    const init = vi.mocked(fetch).mock.calls[0][1]!;
    expect(init.method).toBe("POST");
    expect(await new Response(init.body).text()).toBe('{"queries":[]}');
    const headers = new Headers(init.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.has("cookie")).toBe(false);
  });

  it("rejects invalid IDs and traversal before proxying", async () => {
    const invalid = await GET(request(), { params: Promise.resolve({ id: "../etc/passwd", path: [] }) });
    expect(invalid.status).toBe(400);
    const traversal = await GET(request(), context(["..", "secret"]));
    expect(traversal.status).toBe(400);
    expect(db.findFirst).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("allows only relative redirects within this session's Grafana prefix", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/grafana/other/d/incident/incident" } }));
    const res = await GET(request(), context());
    expect(res.status).toBe(502);
    expect(res.headers.get("location")).toBeNull();

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/grafana/" + id + "/login" } }));
    const allowed = await GET(request(), context());
    expect(allowed.status).toBe(302);
    expect(allowed.headers.get("location")).toBe(`/grafana/${id}/login`);
  });
});
