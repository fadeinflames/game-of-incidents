"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export function CopyableCodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (!pre.current) return;
    // Markdown adds a newline when rendering a code block. Keep only the author's line breaks.
    const text = (pre.current.textContent ?? "").replace(/\n$/, "");
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Скопировано");
    } catch {
      setStatus("Выделите текст и скопируйте вручную");
    }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-actions">
        <span role="status">{status}</span>
        <button type="button" className="btn" onClick={copy}>Копировать</button>
      </div>
      <pre ref={pre}>{children}</pre>
    </div>
  );
}
