"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { postJson, POST_TIMEOUT_MS } from "@/lib/post-json";

export function StartButton({ scenarioId }: { scenarioId: string }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  useEffect(() => setReady(true), []);

  async function reconcile() {
    setBusy(true);
    setUncertain(true);
    try {
      const response = await fetch("/api/v1/me", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (body.version !== 1 || !body.data || !("activeSession" in body.data)) throw new Error();
      const active = body.data.activeSession;
      if (active === null) {
        setUncertain(false);
        setError("Сервер не нашёл активной попытки. Можно запустить тренировку снова.");
      } else if (typeof active?.id === "string" && active.id) {
        router.push(`/sessions/${encodeURIComponent(active.id)}`);
        return;
      } else throw new Error();
    } catch {
      setError("Не удалось узнать, запущена ли тренировка. Проверь связь и уточни состояние попытки.");
    }
    setBusy(false);
  }

  async function start() {
    setBusy(true);
    setError(null);
    if (uncertain) return reconcile();
    const r = await postJson("/api/sessions", { scenarioId }, { timeoutMs: POST_TIMEOUT_MS.start });
    if (!r.status || r.status >= 500 || (r.ok && !r.data.id)) return reconcile();
    if (!r.ok) {
      setBusy(false);
      setError(r.error);
      return;
    }
    // the button stays busy while the router navigates: a second click would start a second stand
    router.push(`/sessions/${r.data.id}`);
  }

  return (
    <div className="flex flex-col gap-2">
      <button className="btn btn-primary w-full justify-center py-3 text-base" onClick={start} disabled={!ready || busy} data-testid="start-session">
        {uncertain ? (busy ? "Ищем активную попытку…" : "Уточнить состояние") : busy ? "Поднимаем окружение…" : "▶ Запустить"}
      </button>
      {error && (
        <p className="text-sm" style={{ color: "var(--bad)" }} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
