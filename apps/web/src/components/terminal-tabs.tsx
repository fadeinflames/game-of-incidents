"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { Terminal, type TerminalHandle } from "./terminal";

// The gateway allows three simultaneous connections per training session.
const MAX_TABS = 3;
const SR_PREF_KEY = "wom.terminal.screenReader";

export function TerminalTabs({ sessionId, wsBase, onExit }: {
  sessionId: string;
  wsBase: string;
  onExit: () => boolean;
}) {
  const [tabs, setTabs] = useState([1]);
  const [active, setActive] = useState(1);
  const [screenReader, setScreenReader] = useState(false);
  const nextId = useRef(2);
  const selectedTab = useRef<HTMLButtonElement>(null);
  const terminal = useRef<TerminalHandle>(null);

  useEffect(() => {
    try {
      setScreenReader(localStorage.getItem(SR_PREF_KEY) === "1");
    } catch {}
  }, []);

  function toggleScreenReader() {
    const enabled = !screenReader;
    setScreenReader(enabled);
    try {
      localStorage.setItem(SR_PREF_KEY, enabled ? "1" : "0");
    } catch {}
  }

  function select(id: number, focus: "tab" | "shell", openTabs = tabs) {
    // The new panel must be visible and its refs attached before moving focus.
    flushSync(() => {
      setTabs(openTabs);
      setActive(id);
    });
    if (focus === "tab") selectedTab.current?.focus();
    else terminal.current?.focus();
  }

  function open() {
    if (tabs.length >= MAX_TABS) return;
    const id = nextId.current++;
    select(id, "shell", [...tabs, id]);
  }

  function close() {
    if (tabs.length === 1) return;
    const remaining = tabs.filter((id) => id !== active);
    const neighbor = remaining[Math.min(tabs.indexOf(active), remaining.length - 1)];
    select(neighbor, "tab", remaining);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let target: number;
    switch (event.key) {
      case "ArrowLeft": target = (index + tabs.length - 1) % tabs.length; break;
      case "ArrowRight": target = (index + 1) % tabs.length; break;
      case "Home": target = 0; break;
      case "End": target = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(tabs[target], "tab");
  }

  return (
    <div className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] px-2 py-1">
        <div role="tablist" aria-label="Терминалы" className="flex flex-wrap gap-1">
          {tabs.map((id, index) => (
            <button key={id} type="button" role="tab" id={`terminal-tab-${id}`}
              aria-controls={`terminal-panel-${id}`} aria-selected={active === id}
              tabIndex={active === id ? 0 : -1} ref={active === id ? selectedTab : null}
              className="rounded-t border-b-2 border-transparent px-2 py-1.5 text-xs text-muted hover:text-[var(--text)] aria-selected:border-accent aria-selected:bg-[var(--panel-2)] aria-selected:font-semibold aria-selected:text-[var(--text)]"
              onClick={() => select(id, "shell")} onKeyDown={(event) => navigate(event, index)}>
              Терминал {id}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Открыть терминал"
          title={tabs.length === MAX_TABS ? "Все три терминала открыты" : "Открыть терминал"}
          disabled={tabs.length >= MAX_TABS} onClick={open} className="btn size-8 justify-center p-0">+</button>
        {tabs.length > 1 && (
          <button type="button" aria-label={`Закрыть терминал ${active}`} title={`Закрыть терминал ${active}`}
            onClick={close} className="btn ml-auto size-8 justify-center p-0">×</button>
        )}
      </div>
      {/* Overlap the panels so background PTYs retain their dimensions and keep receiving output. */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1">
        {tabs.map((id) => (
          <div key={id} role="tabpanel" id={`terminal-panel-${id}`} aria-labelledby={`terminal-tab-${id}`}
            inert={active !== id} className={`col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col ${active === id ? "" : "invisible"}`}>
            <Terminal ref={active === id ? terminal : null} sessionId={sessionId} wsBase={wsBase} onExit={onExit}
              screenReader={screenReader} onToggleScreenReader={toggleScreenReader} />
          </div>
        ))}
      </div>
    </div>
  );
}
