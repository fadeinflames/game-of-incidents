// Only deployment configuration may widen connect-src. The page origin is covered by 'self'.
export function pagePolicy(nonce: string, terminalUrl?: string): string {
  let socket = "";
  if (terminalUrl) {
    const url = new URL(terminalUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Invalid ORCHESTRATOR_PUBLIC_URL");
    socket = ` ${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`;
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "worker-src 'self'",
    // xterm and the draggable split pane set element styles as their dimensions change.
    "style-src 'self' 'unsafe-inline'",
    `connect-src 'self'${socket}`,
    "img-src 'self' data:", "font-src 'self' data:", "object-src 'none'", "frame-ancestors 'none'",
    "base-uri 'self'", "form-action 'self'",
  ].join("; ");
}
