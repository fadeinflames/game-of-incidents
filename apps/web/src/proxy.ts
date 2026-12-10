import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  // Layouts do not receive the child route's params. Supply only the pathname to the shared sign-in guard.
  const headers = new Headers(req.headers);
  headers.set("x-wom-auth-path", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/scenarios/:slug", "/sessions/:id", "/grafana/:path*"] };
