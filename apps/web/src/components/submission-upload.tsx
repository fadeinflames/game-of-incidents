"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { postJson, POST_TIMEOUT_MS } from "@/lib/post-json";
import { archiveProblem } from "@/lib/upload-check";

/** `maxBytes`: the server's limit for an archive (ZIP_MAX_BYTES), passed in because this file runs in the browser */
export function SubmissionUpload({ maxBytes }: { maxBytes: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [archive, setArchive] = useState<File | null>(null);
  const problem = archive && archiveProblem(archive, maxBytes);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; issues?: string[] } | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!archive || problem || busy) return;
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    setBusy(true);
    setMsg(null);
    try {
      const r = await postJson("/api/author/submissions", form, { timeoutMs: POST_TIMEOUT_MS.upload });
      if (!r.ok) {
        // every problem at once: the author fixes the archive in one go instead of one error per upload
        const issues = Array.isArray(r.data.issues) ? r.data.issues.filter((i: unknown): i is string => typeof i === "string") : [];
        setMsg({ ok: false, text: r.error, issues });
        return;
      }
      setMsg({ ok: true, text: r.data.status === "LINT_FAILED" ? "Архив принят, но в формате есть ошибки, см. заявку" : "Архив принят, формат в порядке. Заявка ждёт проверки модератором." });
      formEl.reset();
      setArchive(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="panel flex flex-col gap-3 p-4" data-testid="submission-form">
      <div className="flex items-center gap-3">
        {archive && <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{archive.name}</span>}
        <label className={`btn relative justify-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent has-[:disabled]:opacity-50 ${archive ? "shrink-0 text-sm" : "btn-primary w-full"}`}>
          <input
            id="archive"
            name="archive"
            type="file"
            accept=".zip,application/zip"
            required
            disabled={busy}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 file:cursor-pointer disabled:cursor-not-allowed"
            aria-describedby="archive-limit"
            aria-invalid={!!problem}
            onChange={(e) => {
              setArchive(e.currentTarget.files?.[0] ?? null);
              setMsg(null);
            }}
          />
          {!archive && (
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M3 19V5a1 1 0 0 1 1-1h5l3 3h7a1 1 0 0 1 1 1v3M3 19l3-8h16l-3 8H3Z" />
            </svg>
          )}
          {archive ? "Заменить" : "Выбрать ZIP-архив"}
        </label>
      </div>
      <p id="archive-limit" className="text-sm text-muted">
        До {Math.round(maxBytes / 1024 / 1024)} МБ. В архиве нужен файл <code>scenario.yaml</code>.
      </p>
      {problem && <p role="alert" className="text-sm text-bad">{problem}</p>}
      {archive && !problem && (
        <button className="btn btn-primary justify-center" disabled={busy} type="submit" data-testid="submission-submit">
          {busy ? "Загружаем…" : "Загрузить сценарий"}
        </button>
      )}
      {msg && (
        <div className="text-sm" style={{ color: msg.ok ? "var(--ok)" : "var(--bad)" }} role={msg.ok ? "status" : "alert"}>
          <p>{msg.text}</p>
          {msg.issues && msg.issues.length > 0 && (
            <ul className="mt-1 list-disc pl-5" data-testid="submission-issues">
              {msg.issues.map((i, k) => (
                <li key={k}>{i}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
