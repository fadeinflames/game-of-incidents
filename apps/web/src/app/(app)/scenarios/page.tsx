import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { ScenariosView } from "@/components/scenarios-view";
import { getPlayerCatalog } from "@/lib/catalog-data";

export const metadata: Metadata = { title: "Сценарии" };

export default async function ScenariosPage() {
  const user = await requireUser();
  const { items: groupedScenarios, capacity, activeSession } = await getPlayerCatalog(user.id);

  return <ScenariosView
    userId={user.id}
    scenarios={groupedScenarios}
    capacity={capacity}
    activeSession={activeSession && { id: activeSession.id, expiresAt: activeSession.expiresAt, scenario: { title: activeSession.scenarioTitle } }}
    serverNow={Date.now()}
    warmups={process.env.WOM_WARMUPS !== "0"}
  />;
}
