"use client";

import { useState } from "react";
import { postJson } from "@/lib/post-json";

export function LogoutButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logout() {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson("/api/auth/logout");
      if (!r.ok) {
        setError(r.error);
        return;
      }
      // Discard the in-memory App Router cache and invalidate other windows of this origin.
      try { localStorage.setItem("goi-logout", crypto.randomUUID()); } catch {}
      window.location.replace("/login");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn px-3 py-1 text-xs" onClick={logout} disabled={busy}>
        Выйти
      </button>
      {error && (
        <span className="text-xs" style={{ color: "var(--bad)" }} role="alert">
          {error}
        </span>
      )}
    </>
  );
}
