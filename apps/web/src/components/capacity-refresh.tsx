"use client";

import { useRouter } from "next/navigation";

export function CapacityRefresh() {
  const router = useRouter();
  return <button type="button" className="min-h-9 rounded-md border border-[var(--border-strong)] px-3 text-sm underline" data-testid="capacity-refresh" onClick={() => router.refresh()}>Обновить доступность</button>;
}
