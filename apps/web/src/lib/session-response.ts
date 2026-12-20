/** A poll answer only applies to its session and cannot replace a newer visible answer. */
export function isFreshSessionResponse(
  requested: number,
  latestShown: number,
  expectedSessionId: string,
  responseSessionId: unknown,
): boolean {
  return requested >= latestShown && responseSessionId === expectedSessionId;
}
