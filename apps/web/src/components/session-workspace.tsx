"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

const MIN_BRIEF = 28;
const MAX_BRIEF = 62;
const DEFAULT_BRIEF = 38;
const BRIEF_WIDTH_KEY = "wom.session.briefWidth";

export function SessionWorkspace({ children: [brief, terminal], reference, wide }: {
  children: [ReactNode, ReactNode];
  reference: ReactNode;
  wide: boolean;
}) {
  const [briefWidth, setBriefWidth] = useState(DEFAULT_BRIEF);
  const columns = useRef<HTMLDivElement>(null);
  const grabOffset = useRef(0);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(BRIEF_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= MIN_BRIEF && saved <= MAX_BRIEF) setBriefWidth(saved);
    } catch {}
  }, []);

  function resize(percent: number) {
    const width = Math.max(MIN_BRIEF, Math.min(MAX_BRIEF, percent));
    setBriefWidth(width);
    try { localStorage.setItem(BRIEF_WIDTH_KEY, String(width)); } catch {}
  }

  function resetWidth() {
    setBriefWidth(DEFAULT_BRIEF);
    try { localStorage.removeItem(BRIEF_WIDTH_KEY); } catch {}
  }

  return (
    <div className={"session-workspace grid grid-cols-1 gap-4 lg:h-[calc(100dvh-7.75rem)] lg:min-h-[520px] " +
      (reference && !wide ? "xl:grid-cols-[minmax(0,1fr)_clamp(18rem,21%,30rem)]" : "")}>
      <div ref={columns} style={{ "--brief-width": `${briefWidth}%` } as CSSProperties}
        className={`grid min-h-0 min-w-0 grid-cols-1 gap-y-4 lg:h-full ${wide ? "lg:grid-cols-[minmax(0,1fr)]" : "lg:grid-cols-[var(--brief-width)_1.5rem_minmax(0,1fr)]"}`}>
        <div className={wide ? "contents lg:hidden" : "contents"}>{brief}</div>
        <div
          role="separator"
          tabIndex={0}
          aria-label="Ширина брифа"
          aria-controls="session-brief-pane"
          aria-orientation="vertical"
          aria-valuemin={MIN_BRIEF}
          aria-valuemax={MAX_BRIEF}
          aria-valuenow={Math.round(briefWidth)}
          aria-valuetext={`${Math.round(briefWidth)} %`}
          title="Ширина брифа · потяни или используй стрелки ← → · двойной клик или 0 — стандартная ширина"
          className={`group hidden cursor-col-resize touch-none select-none items-center justify-center rounded focus-visible:-outline-offset-2 ${wide ? "lg:hidden" : "lg:flex"}`}
          onDoubleClick={resetWidth}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            grabOffset.current = e.clientX - e.currentTarget.getBoundingClientRect().left;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId) || !columns.current) return;
            const bounds = columns.current.getBoundingClientRect();
            resize(100 * (e.clientX - bounds.left - grabOffset.current) / bounds.width);
          }}
          onKeyDown={(e) => {
            const step = 2;
            switch (e.key) {
              case "ArrowLeft": resize(briefWidth - step); break;
              case "ArrowRight": resize(briefWidth + step); break;
              case "Home": resize(MIN_BRIEF); break;
              case "End": resize(MAX_BRIEF); break;
              case "0": resetWidth(); break;
              default: return;
            }
            e.preventDefault();
          }}
        >
          <span className="h-12 w-1 rounded-full bg-[var(--border-strong)] group-hover:bg-accent group-focus-visible:bg-accent group-active:bg-accent" />
        </div>
        {terminal}
      </div>
      <div className={wide ? "contents lg:hidden" : "contents"}>{reference}</div>
    </div>
  );
}
