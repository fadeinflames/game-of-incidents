import { describe, expect, it } from "vitest";
import { isFreshSessionResponse } from "@/lib/session-response";

describe("poll response ordering", () => {
  it("skips an older poll after a newer action response was shown", () => {
    expect(isFreshSessionResponse(4, 5, "session-a", "session-a")).toBe(false);
  });

  it("accepts the latest response for the current attempt only", () => {
    expect(isFreshSessionResponse(5, 5, "session-a", "session-a")).toBe(true);
    expect(isFreshSessionResponse(6, 5, "session-a", "session-a")).toBe(true);
  });

  it("skips a response for another session", () => {
    expect(isFreshSessionResponse(5, 5, "session-a", "session-b")).toBe(false);
  });
});
