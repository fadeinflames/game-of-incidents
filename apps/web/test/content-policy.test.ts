import { expect, it } from "vitest";
import { pagePolicy } from "@/lib/content-policy";

it("confines page scripts and terminal connections to the configured origins", () => {
  const policy = pagePolicy("abc", "https://example.org:8443/path?q=foo");
  expect(policy).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
  expect(policy).toContain("connect-src 'self' wss://example.org:8443;");
  expect(policy).not.toContain("foo");
  expect(policy).not.toContain("unsafe-eval");
  expect(pagePolicy("a", "http://127.0.0.1:3080")).toContain("ws://127.0.0.1:3080;");
  expect(() => pagePolicy("a", "file:///test")).toThrow();
});
