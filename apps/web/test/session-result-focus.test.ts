import { describe, expect, it, vi } from "vitest";
import { focusResultSummary } from "@/components/session-view";

describe("returning to a check result", () => {
  it("focuses the result summary without implicit scrolling then scrolls it into view", () => {
    const focus = vi.fn();
    const scrollIntoView = vi.fn();
    const summary = { focus, scrollIntoView } as unknown as HTMLElement;

    focusResultSummary(summary, false);

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
  });

  it("uses immediate scrolling when reduced motion is preferred", () => {
    const focus = vi.fn();
    const scrollIntoView = vi.fn();
    const summary = { focus, scrollIntoView } as unknown as HTMLElement;

    focusResultSummary(summary, true);

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
  });
});
