const unsafeControls = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

export function requiresPasteConfirmation(value: string) {
  return unsafeControls.test(value);
}

export function visibleControls(value: string) {
  return Array.from(value, c => unsafeControls.test(c) ? JSON.stringify(c).slice(1, -1) === c
    ? "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0") : JSON.stringify(c).slice(1, -1) : c).join("");
}

export function cleanSelection(text: string) {
  return Array.from(text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")).filter(c => c === "\n" || !unsafeControls.test(c)).join("");
}

export function findScrollbackMatch(
  lines: readonly string[],
  query: string,
  currentLine: number,
  direction: 1 | -1,
): number | null {
  if (!query) return null;
  const matches = lines.flatMap((line, index) => line.includes(query) ? [index] : []);
  if (!matches.length) return null;
  if (direction > 0) return matches.find((line) => line > currentLine) ?? matches[0];
  return [...matches].reverse().find((line) => line < currentLine) ?? matches[matches.length - 1];
}
