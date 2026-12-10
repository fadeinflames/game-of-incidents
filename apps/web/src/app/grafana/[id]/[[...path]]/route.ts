import { NextResponse } from "next/server";
import { prisma } from "@wom/db";
import { getCurrentUser } from "@/lib/auth";
import { isObservabilityScenario } from "@/lib/observability";
import { crossOriginResponse, readBodyCapped } from "@/lib/http";

type Context = { params: Promise<{ id: string; path?: string[] }> };

const SESSION_ID = /^c[a-z0-9]{24}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;
const MAX_POST_BYTES = 2 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

function jsonError(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

function safePath(id: string, segments: string[] | undefined): string | null {
  if (!SESSION_ID.test(id)) return null;
  const path = segments ?? [];
  if (path.some((part) => !SAFE_SEGMENT.test(part) || part === "." || part === "..")) return null;
  return `/grafana/${id}/${path.map(encodeURIComponent).join("/")}`;
}

function forwardedRequestHeaders(request: Request) {
  const headers = new Headers();
  for (const name of ["accept", "content-type", "range", "if-none-match", "if-modified-since", "origin", "referer"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

function forwardedResponseHeaders(upstream: Response, requestUrl: URL, prefix: string) {
  const headers = new Headers(NO_STORE);
  for (const name of [
    // Node fetch may decompress an upstream body while retaining its compressed Content-Length.
    "content-type", "content-range", "accept-ranges", "etag", "last-modified",
    "content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "vary",
  ]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  const location = upstream.headers.get("location");
  if (location) {
    // Redirects must stay on the same origin and inside this session's own Grafana mount.
    if (location.startsWith("//") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(location)) return null;
    let destination: URL;
    try {
      destination = new URL(location, requestUrl);
    } catch {
      return null;
    }
    if (destination.origin !== requestUrl.origin || !destination.pathname.startsWith(prefix)) return null;
    headers.set("location", location);
  }
  return headers;
}

async function proxyGrafana(request: Request, context: Context) {
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Нужно войти заново");

  const { id, path } = await context.params;
  const upstreamPath = safePath(id, path);
  if (!upstreamPath) return jsonError(400, "Некорректный адрес Grafana");

  const session = await prisma.trainingSession.findFirst({
    where: { id, userId: user.id },
    select: {
      status: true,
      expiresAt: true,
      scenario: { select: { slug: true } },
    },
  });
  if (!session || !isObservabilityScenario(session.scenario.slug)) return jsonError(404, "Сессия не найдена");
  if (
    (session.status !== "RUNNING" && session.status !== "CHECKING") ||
    !session.expiresAt || session.expiresAt.getTime() <= Date.now()
  ) return jsonError(404, "Сессия не найдена");

  if (request.method === "POST") {
    const foreign = crossOriginResponse(request);
    if (foreign) {
      foreign.headers.set("Cache-Control", "no-store");
      return foreign;
    }
  }

  const body = request.method === "POST" ? await readBodyCapped(request, MAX_POST_BYTES) : undefined;
  if (body === null) return jsonError(413, "Запрос Grafana слишком большой");

  const requestUrl = new URL(request.url);
  const query = requestUrl.search;
  const target = new URL(`${upstreamPath}${query}`, process.env.ORCHESTRATOR_URL ?? "http://127.0.0.1:3080");
  const headers = forwardedRequestHeaders(request);
  headers.set("x-internal-token", process.env.INTERNAL_TOKEN ?? "");
  headers.set("x-wom-user-id", user.id);
  const requestBody = body === undefined ? undefined : new Uint8Array(body).buffer;

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return jsonError(502, "Grafana временно недоступна");
  }

  const prefix = `/grafana/${id}/`;
  const responseHeaders = forwardedResponseHeaders(upstream, requestUrl, prefix);
  if (!responseHeaders) return jsonError(502, "Grafana вернула недопустимое перенаправление");
  const responseBody = request.method === "HEAD" || upstream.status === 204 || upstream.status === 304 ? null : upstream.body;
  return new Response(responseBody, { status: upstream.status, headers: responseHeaders });
}

export async function GET(request: Request, context: Context) {
  return proxyGrafana(request, context);
}

export async function HEAD(request: Request, context: Context) {
  return proxyGrafana(request, context);
}

export async function POST(request: Request, context: Context) {
  return proxyGrafana(request, context);
}
