"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

const DISMISSED = "goi-pwa-help-dismissed";

export function PwaSetup() {
  const pathname = usePathname();
  const [offer, setOffer] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    const restoreTheme = () => {
      let theme: string | null = null;
      try { theme = localStorage.getItem("wom:theme"); } catch { /* use OS preference */ }
      document.documentElement.dataset.theme = theme === "light" || theme === "dark" ? theme : "system";
    };
    restoreTheme();
    const installed = matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setStandalone(installed);
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    try { setOffer(apple && !installed && !localStorage.getItem(DISMISSED)); } catch {}

    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let lastCheck = Date.now();
    const check = () => {
      if (!disposed && registration?.waiting && navigator.serviceWorker.controller) setWaiting(true);
    };
    const track = () => {
      const installing = registration?.installing;
      installing?.addEventListener("statechange", check);
      check();
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((reg) => {
        if (disposed) return;
        registration = reg;
        registration.addEventListener("updatefound", track);
        track();
      }).catch(() => {});
    }
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastCheck > 3600_000) {
        lastCheck = Date.now();
        registration?.update().catch(() => {});
      }
    };
    // Only invalidate a restored page when the account changed. Returning from Grafana
    // must not reload the terminal or make a second shell.
    let restoreEpoch = 0;
    const loggedOut = () => {
      ++restoreEpoch;
      document.documentElement.style.visibility = "hidden";
      window.location.replace("/login");
    };
    let epoch: string | null = null;
    try { epoch = localStorage.getItem("goi-logout"); } catch {}
    const onStorage = (event: StorageEvent) => { if (event.key === "goi-logout") loggedOut(); else if (event.key === "wom:theme") restoreTheme(); };
    const onRestore = async (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      try {
        if (epoch !== localStorage.getItem("goi-logout")) return loggedOut();
      } catch { return window.location.reload(); }
      const main = document.querySelector<HTMLElement>("main[data-account]");
      if (main) {
        const generation = ++restoreEpoch;
        try {
          const reply = await fetch("/api/v1/me", { cache: "no-store", signal: AbortSignal.timeout(8000) });
          if (generation !== restoreEpoch || disposed) return;
          if (reply.status === 401) return loggedOut();
          if (!reply.ok) return window.location.reload();
          const account = (await reply.json()).data?.user;
          if (generation !== restoreEpoch || disposed) return;
          if (account?.id !== main.dataset.account || account?.role !== main.dataset.role) return window.location.reload();
        } catch {
          if (generation === restoreEpoch && !disposed) window.location.reload();
          return;
        }
      }
      document.documentElement.style.visibility = "";
    };
    const onLeave = (event: PageTransitionEvent) => {
      ++restoreEpoch;
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onRestore);
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      registration?.removeEventListener("updatefound", track);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener("pagehide", onLeave);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (pathname.startsWith("/sessions/") || pathname === "/install") return null;
  const back = standalone && pathname !== "/scenarios" && pathname !== "/login" && pathname !== "/register";
  return <>
    {back && <nav aria-label="Навигация приложения" className="flex items-center justify-between bg-panel px-3 py-1 text-sm">
      <button className="btn" onClick={() => history.length > 1 ? history.back() : location.assign("/scenarios")}>← Назад</button>
      <a href="/scenarios" className="btn">К каталогу</a>
    </nav>}
    {(offer || waiting) && <aside aria-label={waiting ? "Обновление GOI" : "Установка GOI"}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-xl border border-line bg-panel p-4 text-fg shadow-xl"
      style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
      {waiting ? <>
        <p className="text-sm"><strong>Обновление готово.</strong> Оно применится, когда вы закроете все окна после тренировки.</p>
        <button className="btn" onClick={() => setWaiting(false)}>Позже</button>
      </> : <>
        <a className="flex-1 text-accent underline" href="/install">Как установить на iPhone или iPad</a>
        <button className="btn" aria-label="Закрыть" onClick={() => {
          setOffer(false);
          try { localStorage.setItem(DISMISSED, "1"); } catch {}
        }}>×</button>
      </>}
    </aside>}
  </>;
}
