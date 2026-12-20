import { getCurrentUser } from "@/lib/auth";
import { badRequest, crossOriginResponse, readJson, tooMany, unauthorized } from "@/lib/http";
import { clientKeyFromRequest, rateLimit } from "@/lib/rate-limit";

// Count outcomes in the existing log stream. Do not retain queries, slugs, identities or full request objects.
const actions = new Set(["empty", "results", "open", "recovered"]);

export async function POST(req: Request) {
  const foreign = crossOriginResponse(req);
  if (foreign) return foreign;
  const gate = rateLimit(clientKeyFromRequest(req, "catalog-events"), { limit: 90, windowMs: 60_000 });
  if (!gate.ok) return tooMany(gate.retryAfterMs, "Слишком много запросов.");
  if (!await getCurrentUser()) return unauthorized();
  const body = await readJson(req, { maxBytes: 64 });
  if (!body.ok) return body.response;
  const { action } = body.data;
  if (typeof action !== "string" || !actions.has(action) || Object.keys(body.data).length !== 1) {
    return badRequest("Неизвестное событие каталога.");
  }
  console.info(JSON.stringify({ event: "catalog_search", action }));
  return new Response(null, { status: 204 });
}
