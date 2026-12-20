import { createHash } from "node:crypto";

// updatedAt is the same compare-and-set token used to commit the result. Keep kind's node names below 63 bytes.
export function submissionSessionId(id: string, claimedAt: Date) {
  const key = createHash("sha256").update(id).update("/").update(claimedAt.toISOString()).digest("hex").slice(0, 24);
  return `submission-${key}`;
}
