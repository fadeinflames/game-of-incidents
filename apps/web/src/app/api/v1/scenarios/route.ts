import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getPlayerCatalog } from "@/lib/catalog-data";

export const dynamic = "force-dynamic";
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ version: 1, error: { code: "unauthorized", message: "Нужно войти заново" } }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const data = await getPlayerCatalog(user.id);
  return NextResponse.json({ version: 1, data: { ...data, serverNow: new Date().toISOString() } }, { headers: { "Cache-Control": "private, no-store" } });
}
