import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/catalog/events/route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ getCurrentUser: auth }));
afterEach(() => vi.restoreAllMocks());

function send(body: unknown, origin = "https://app.test") {
  return POST(new Request("https://app.test/api/catalog/events", {
    method: "POST", headers: { origin, host: "app.test", "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

it("accepts only signed-in, same-origin aggregate outcomes and logs no other fields", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  auth.mockResolvedValue(null);
  expect((await send({ action: "empty" })).status).toBe(401);
  auth.mockResolvedValue({ id: "private" });
  expect((await send({ action: "empty" }, "https://elsewhere.test")).status).toBe(403);
  expect((await send({ action: "empty", q: "private" })).status).toBe(400);
  expect((await send({ action: "private" })).status).toBe(400);
  for (const action of ["empty", "results", "open", "recovered"]) {
    expect((await send({ action })).status).toBe(204);
    expect(log).toHaveBeenLastCalledWith(JSON.stringify({ event: "catalog_search", action }));
  }
  expect(log).toHaveBeenCalledTimes(4);
});
