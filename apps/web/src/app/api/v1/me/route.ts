import { NextResponse } from "next/server";
import { prisma } from "@wom/db";
import { getCurrentUser } from "@/lib/auth";
import { ACTIVE_SESSION_STATUSES } from "@/lib/labels";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ version: 1, error: { code: "unauthorized", message: "Нужно войти заново" } }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const active = await prisma.trainingSession.findFirst({
    where: { userId: user.id, status: { in: [...ACTIVE_SESSION_STATUSES] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, expiresAt: true, scenario: { select: { title: true } }, material: { select: { title: true } } },
  });
  // A separate public HTTPS gateway is optional. Never expose the internal service URL.
  const gateway = process.env.ORCHESTRATOR_PUBLIC_URL;
  const terminalOrigin = gateway?.startsWith("https://") ? new URL(gateway).origin : null;
  return NextResponse.json({ version: 1, data: {
    terminalOrigin,
    ...(process.env.WOM_WARMUPS === "0" ? {} : { capabilities: { warmups: 1 } }),
    user: { id: user.id, username: user.username, role: user.role },
    activeSession: active ? { id: active.id, status: active.status, expiresAt: active.expiresAt?.toISOString() ?? null, scenarioTitle: active.material?.title ?? active.scenario.title } : null,
    serverNow: new Date().toISOString(),
  } }, { headers: { "Cache-Control": "private, no-store" } });
}
