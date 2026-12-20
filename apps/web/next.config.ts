import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    return [
      { source: "/sw.js", headers: [
        { key: "Cache-Control", value: "no-cache, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
        { key: "Content-Security-Policy", value: "default-src 'self'; object-src 'none'; base-uri 'none'" },
      ] },
      ...["/api/:path*", "/grafana/:path*", "/sessions/:path*", "/history", "/scenarios/:path*", "/admin/:path*", "/author"]
        .map((source) => ({ source, headers: [{ key: "Cache-Control", value: "private, no-store" }] })),
    ];
  },
  // @wom/db is TypeScript source inside the workspace
  transpilePackages: ["@wom/db", "@wom/scenario", "@wom/runtime"],
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  // dev server only: hosts allowed to load /_next dev resources (LAN demo + e2e via 127.0.0.1)
  allowedDevOrigins: ["127.0.0.1", ...(process.env.ALLOWED_DEV_ORIGINS?.split(",") ?? [])],
  turbopack: {
    // npm workspaces: `next` lives in the repository root node_modules
    root: path.resolve(process.cwd(), "../.."),
  },
};

export default nextConfig;
