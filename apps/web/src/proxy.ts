import { NextResponse, type NextRequest } from "next/server";
import { pagePolicy } from "./lib/content-policy";

export function proxy(req: NextRequest) {
  // Layouts do not receive the child route's params. Supply only the pathname to the shared sign-in guard.
  const headers = new Headers(req.headers);
  headers.set("x-wom-auth-path", req.nextUrl.pathname);
  // Grafana owns its HTML. Its scripts cannot use a Next.js nonce.
  if (process.env.NODE_ENV !== "production" || req.nextUrl.pathname.startsWith("/grafana/")) {
    return NextResponse.next({ request: { headers } });
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = pagePolicy(nonce, process.env.ORCHESTRATOR_PUBLIC_URL);
  // Next reads the request policy when rendering its inline bootstrap and hydration scripts.
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: ["/", "/login", "/register", "/changelog", "/history", "/author", "/install", "/admin/:path*",
    "/scenarios", "/scenarios/:slug", "/sessions/:id", "/grafana/:path*"],
};
