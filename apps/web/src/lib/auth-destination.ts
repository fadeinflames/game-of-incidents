// Only the pathname of a scenario or session may survive a login. Query strings can contain private data.
export function authDestination(value: unknown): string {
  return typeof value === "string" && /^\/(?:scenarios|sessions)\/[A-Za-z0-9_-]{1,100}$/.test(value) ? value : "/scenarios";
}

export function authLink(page: "/login" | "/register", destination: string): string {
  return destination === "/scenarios" ? page : `${page}?next=${encodeURIComponent(destination)}`;
}
