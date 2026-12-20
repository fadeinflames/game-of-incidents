import { describe, expect, it } from "vitest";
import { findScrollbackMatch, cleanSelection, requiresPasteConfirmation, visibleControls } from "@/lib/terminal-scrollback";

describe("terminal scrollback search", () => {
  it("preserves printable text, removes hidden controls and discloses a final newline", () => {
    expect(cleanSelection("\x1b[31mтест\x1b[0m\u202E\n")).toBe("тест\n");
    expect(requiresPasteConfirmation("тест")).toBe(false);
    for (const mark of ["\n", "\r", "\t", "\x1b", "\x9b", "\u202E"]) {
      expect(requiresPasteConfirmation("line" + mark)).toBe(true);
      expect(visibleControls("line" + mark)).not.toContain(mark);
    }
    expect(visibleControls("строка\n")).toBe("строка\\n");
  });
  const lines = ["first marker", "middle", "last marker"];

  it("moves forward and wraps to the first match", () => {
    expect(findScrollbackMatch(lines, "marker", 0, 1)).toBe(2);
    expect(findScrollbackMatch(lines, "marker", 2, 1)).toBe(0);
  });

  it("moves backward and wraps to the last match", () => {
    expect(findScrollbackMatch(lines, "marker", 2, -1)).toBe(0);
    expect(findScrollbackMatch(lines, "marker", 0, -1)).toBe(2);
  });

  it("returns no match for an empty query or absent text", () => {
    expect(findScrollbackMatch(lines, "", 0, 1)).toBeNull();
    expect(findScrollbackMatch(lines, "absent", 0, 1)).toBeNull();
  });
});
