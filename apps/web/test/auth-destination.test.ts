import { describe, expect, it } from "vitest";
import { authDestination, authLink } from "@/lib/auth-destination";

describe("returning to a training link after authentication", () => {
  it.each(["/scenarios/disk-full", "/sessions/abc123"])("keeps the path through login and registration (%s)", (path) => {
    for (const page of ["/login", "/register"] as const) {
      const url = new URL(authLink(page, authDestination(path)), "https://wom.example");
      expect(url.pathname).toBe(page);
      expect(authDestination(url.searchParams.get("next"))).toBe(path);
    }
  });

  it.each([undefined, null, "/admin", "//other.example", "https://other.example", "/sessions/x?token=private", "/scenarios/../admin", "/scenarios/%2F", ["/sessions/x"]])(
    "uses the catalogue for missing or unsupported destinations (%j)", (value) => {
      expect(authDestination(value)).toBe("/scenarios");
      expect(authLink("/login", authDestination(value))).toBe("/login");
    },
  );
});
