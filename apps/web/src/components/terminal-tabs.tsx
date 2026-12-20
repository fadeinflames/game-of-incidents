"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Terminal, type TerminalHandle } from "./terminal";
import "./terminal-workspace.css";
import { cleanSelection, requiresPasteConfirmation, visibleControls } from "@/lib/terminal-scrollback";

// The gateway allows three simultaneous connections per training session.
const MAX_TABS = 3;
const SR_PREF_KEY = "wom.terminal.screenReader";
type Observation = { id: number; tty: number; text: string; hypothesis: string };


export function TerminalTabs({ sessionId, wsBase, onExit, mobileActions }: {
  mobileActions?: ReactNode;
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
  const latestGeneration = useRef<Record<number, number>>({});
  const [generations, setGenerations] = useState<Record<number, number>>({});
  const [modifier, setModifier] = useState<"ctrl" | "alt" | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [undoStacks, setUndoStacks] = useState<Record<number, string[]>>({});
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [observationsOpen, setObservationsOpen] = useState(false);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [confirmPaste, setConfirmPaste] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{ tty: number; generation: number } | null>(null);
  const confirmTargetRef = useRef<{ tty: number; generation: number } | null>(null);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const [workMode, setWorkMode] = useState(false);
  const [keysHidden, setKeysHidden] = useState(false);
  const [keySettingsOpen, setKeySettingsOpen] = useState(false);
  const [keyRow, setKeyRow] = useState(["/", "-", "_", "~", "'", '"']);
  const keyChoices = ["/", "-", "_", "~", "'", '"', "=", ":", "<", ">", ";", "&", "$", "*", "[", "]", "{", "}"];
  const [clipboardError, setClipboardError] = useState(false);
  const draft = drafts[active] ?? "";
  const setDraft = (value: string) => {
    setUndoStacks((current) => ({ ...current, [active]: [...(current[active] ?? []), drafts[active] ?? ""].slice(-50) }));
    setDrafts((current) => ({ ...current, [active]: value }));
  };
  const recordGeneration = useCallback((tabId: number, generation: number) => {
    latestGeneration.current[tabId] = generation;
    setGenerations((current) => current[tabId] === generation ? current : { ...current, [tabId]: generation });
    const target = confirmTargetRef.current;
    if (target?.tty === tabId && target.generation !== generation) {
      confirmTargetRef.current = null;
      setConfirmTarget(null);
      setConfirmPaste(false);
    }
  }, []);
  const capturePasteTarget = (tty: number) => {
    const target = { tty, generation: generations[tty] ?? 0 };
    confirmTargetRef.current = target;
    setConfirmTarget(target);
  };

  function undoDraft() {
    const stack = undoStacks[active] ?? [];
    if (!stack.length) return;
    setConfirmPaste(false);
    setDrafts((current) => ({ ...current, [active]: stack.at(-1) ?? "" }));
    setUndoStacks((current) => ({ ...current, [active]: stack.slice(0, -1) }));
  }

  function moveDraftCursor(direction: -1 | 1) {
    const field = draftField.current;
    if (!field) return;
    const start = field.selectionStart;
    let target = start;
    if (direction < 0) {
      target = start;
      while (target > 0 && /\s/.test(draft[target - 1])) target--;
      while (target > 0 && !/\s/.test(draft[target - 1])) target--;
    } else {
      target = start;
      while (target < draft.length && !/\s/.test(draft[target])) target++;
      while (target < draft.length && /\s/.test(draft[target])) target++;
    }
    field.setSelectionRange(target, target);
    field.focus();
  }

  function selectionToDraft() {
    const text = cleanSelection(terminal.current?.selectedText() ?? "");
    if (!text) return;
    setDraft(text);
    setConfirmPaste(false);
    setClipboardError(false);
    setEditorOpen(true);
  }

  function pinSelection() {
    const text = cleanSelection(terminal.current?.selectedText() ?? "");
    if (!text || observations.length >= 3) return;
    setObservations((current) => [...current, { id: Date.now(), tty: active, text: text.slice(0, 320), hypothesis: "" }]);
  }

  useEffect(() => {
    const update = () => {
      const viewport = window.visualViewport;
      document.documentElement.style.setProperty("--visual-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
      document.documentElement.style.setProperty("--visual-viewport-top", `${viewport?.offsetTop ?? 0}px`);
    };
    try {
      setSymbols(localStorage.getItem("goi-symbols") === "show");
      const savedKeys = JSON.parse(localStorage.getItem("goi-terminal-key-row") ?? "null") as unknown;
      if (Array.isArray(savedKeys) && savedKeys.every((key) => typeof key === "string" && ["/", "-", "_", "~", "'", '"', "=", ":", "<", ">", ";", "&", "$", "*", "[", "]", "{", "}"].includes(key))) setKeyRow(savedKeys);
    } catch {}
    update();
    window.visualViewport?.addEventListener("scroll", update);
    window.visualViewport?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      document.documentElement.style.removeProperty("--visual-viewport-top");
      document.documentElement.style.removeProperty("--visual-viewport-height");
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem("goi-terminal-key-row", JSON.stringify(keyRow)); } catch {}
  }, [keyRow]);

  function sendKey(key: string) {
    let data = key;
    if (modifier === "ctrl" && /^[a-z]$/i.test(key)) data = String.fromCharCode(key.toUpperCase().charCodeAt(0) - 64);
    else if (modifier === "alt") data = `\u001b${key}`;
    setModifier(null);
    terminal.current?.key(data);
  }

  function consumeModifier() { setModifier(null); }

  function pasteText(value: string) {
    if (requiresPasteConfirmation(value)) {
      setDraft(value);
      capturePasteTarget(active);
      setClipboardError(false);
      setEditorOpen(true);
      setConfirmPaste(true);
    } else terminal.current?.insert(value);
  }

  function keyButton(label: string, value: string, testId?: string) {
    return <button key={label} type="button" className={`btn min-h-10 shrink-0 px-3 text-sm ${modifier === label.toLowerCase() ? "border-accent text-accent" : ""}`}
      aria-pressed={modifier === label.toLowerCase() || undefined} data-testid={testId}
      onPointerDown={(event) => event.preventDefault()} onClick={() => sendKey(value)}>{label}</button>;
  }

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
    setModifier(null);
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
    setDrafts(({ [active]: _removed, ...rest }) => rest);
    setUndoStacks(({ [active]: _removed, ...rest }) => rest);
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
    <div className={`panel relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${keyboardActive ? "max-lg:fixed max-lg:inset-x-0 max-lg:top-[var(--visual-viewport-top)] max-lg:z-40 max-lg:!h-[var(--visual-viewport-height)] max-lg:!min-h-0 max-lg:pt-[env(safe-area-inset-top)]" : ""}`}
      onFocusCapture={(event) => { if ((event.target as HTMLElement).matches(".xterm-helper-textarea")) setKeyboardActive(true); }}
      onBlurCapture={() => setTimeout(() => setKeyboardActive(wasActive => wasActive && !!document.activeElement && document.activeElement !== document.body && document.activeElement.closest?.("[data-terminal-workspace]") != null), 0)}
      onPasteCapture={(event) => {
        if (!(event.target as HTMLElement).closest('[data-testid="terminal"]')) return;
        const text = event.clipboardData.getData("text");
        if (!text) return;
        event.preventDefault();
        event.stopPropagation();
        pasteText(text);
      }}
      data-terminal-workspace data-terminal-work-mode={workMode || undefined}>
      {(keyboardActive || workMode) && <div className="flex shrink-0 items-center gap-2 px-2 py-1 text-xs" onClickCapture={e => {
        if ((e.target as HTMLElement).closest("button:not(.btn-primary)")) { setKeyboardActive(false); setWorkMode(false); }
      }}>{mobileActions}</div>}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] px-2 py-1">
        <div role="tablist" aria-label="Терминалы" className="flex flex-wrap gap-1">
          {tabs.map((id, index) => (
            <button key={id} type="button" role="tab" id={`terminal-tab-${id}`}
              aria-controls={`terminal-panel-${id}`} aria-selected={active === id}
              tabIndex={active === id ? 0 : -1} ref={active === id ? selectedTab : null} disabled={editorOpen}
              className="rounded-t border-b-2 border-transparent px-2 py-1.5 text-xs text-muted hover:text-[var(--text)] aria-selected:border-accent aria-selected:bg-[var(--panel-2)] aria-selected:font-semibold aria-selected:text-[var(--text)]"
              onClick={() => select(id, "shell")} onKeyDown={(event) => navigate(event, index)}>
              Терминал {id}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Открыть терминал"
          title={tabs.length === MAX_TABS ? "Все три терминала открыты" : "Открыть терминал"}
          disabled={tabs.length >= MAX_TABS || editorOpen} onClick={open} className="btn size-8 justify-center p-0">+</button>
        {tabs.length > 1 && (
          <button type="button" aria-label={`Закрыть терминал ${active}`} title={`Закрыть терминал ${active}`} disabled={editorOpen}
            onClick={close} className="btn size-8 justify-center p-0">×</button>
        )}
        <details className="relative ml-auto" onMouseDown={e => e.preventDefault()}>
          <summary className="btn cursor-pointer list-none px-2 py-1 text-xs">Ещё</summary>
          <div className="absolute right-0 top-full z-30 mt-1 flex min-w-max flex-col gap-1 rounded border border-[var(--border)] bg-[var(--panel)] p-1 shadow-xl">
            <button type="button" className="btn px-2 py-1 text-left text-xs" aria-expanded={observationsOpen}
              onClick={(event) => { event.currentTarget.closest("details")!.open = false; setObservationsOpen((open) => !open); }} data-testid="terminal-observations-toggle">{observationsOpen ? "Скрыть наблюдения" : "Наблюдения"}</button>
            <button type="button" className="btn px-2 py-1 text-left text-xs" aria-pressed={workMode}
              onClick={() => setWorkMode((mode) => !mode)} data-testid="terminal-work-mode">{workMode ? "Выйти из рабочего режима" : "Рабочий режим"}</button>
            <button type="button" className="btn px-2 py-1 text-left text-xs" onClick={(event) => {
              event.currentTarget.closest("details")!.open = false;
              terminal.current?.blur(); setKeyboardActive(false); setWorkMode(false);
              requestAnimationFrame(() => document.getElementById("session-terminal")?.scrollIntoView());
            }}>К заданию и подсказкам</button>
            <button type="button" className="btn px-2 py-1 text-left text-xs lg:hidden" onClick={(event) => {
              event.currentTarget.closest("details")!.open = false; setKeysHidden(value => !value);
            }}>{keysHidden ? "Показать клавиши" : "Скрыть клавиши"}</button>
          </div>
        </details>
      </div>
      {observationsOpen && <section className="absolute inset-x-0 top-[22%] z-20 max-h-[50%] overflow-auto border-y border-[var(--border)] bg-[var(--panel)] px-2 py-2 text-xs shadow-xl" aria-label="Наблюдения из терминала">
        <button type="button" className="btn float-right px-2 py-1" onClick={() => setObservationsOpen(false)}>Закрыть</button>
        <p className="mb-1" style={{ color: "var(--muted)" }}>Фрагменты хранятся только в памяти этой страницы · {observations.length} / 3</p>
        <div className="mb-2 flex flex-wrap gap-2">
          <button type="button" className="btn px-2 py-1" onPointerDown={(event) => event.preventDefault()} onClick={selectionToDraft}>Выделение → черновик</button>
          <button type="button" className="btn px-2 py-1" onPointerDown={(event) => event.preventDefault()} onClick={pinSelection} disabled={observations.length >= 3}>Закрепить выделение</button>
        </div>
        {observations.map((item) => <article key={item.id} className="mb-2 rounded border border-[var(--border)] p-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <strong>TTY {item.tty}</strong>
            <button type="button" className="btn px-2 py-0.5" aria-label={`Удалить фрагмент TTY ${item.tty}`} onClick={() => setObservations((current) => current.filter((entry) => entry.id !== item.id))}>Удалить</button>
          </div>
          <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{item.text}</pre>
          <label className="mt-1 block">Что проверяю дальше
            <input maxLength={240} autoComplete="off" value={item.hypothesis} onChange={(event) => setObservations((current) => current.map((entry) => entry.id === item.id ? { ...entry, hypothesis: event.target.value } : entry))}
              className="mt-1 w-full rounded border border-[var(--border)] bg-inset px-2 py-1 text-[var(--text)]" aria-label={`Гипотеза для TTY ${item.tty}`} />
          </label>
        </article>)}
      </section>}
      {/* Overlap the panels so background PTYs retain their dimensions and keep receiving output. */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1">
        {tabs.map((id) => (
          <div key={id} role="tabpanel" id={`terminal-panel-${id}`} aria-labelledby={`terminal-tab-${id}`}
            inert={active !== id} className={`col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col ${active === id ? "" : "invisible"}`}>
            <Terminal ref={active === id ? terminal : null} sessionId={sessionId} wsBase={wsBase} onExit={onExit}
              screenReader={screenReader} onToggleScreenReader={toggleScreenReader} keyboardActive={keyboardActive}
              inputModifier={modifier} onModifierConsumed={consumeModifier} tabId={id} onGeneration={recordGeneration} />
          </div>
        ))}
      </div>
      {!keysHidden && <div className="shrink-0 border-t border-[var(--border)] bg-[var(--panel)] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 lg:hidden" data-testid="terminal-keyboard-bar">
        <div className="flex gap-1 overflow-x-auto pb-1" aria-label="Клавиши терминала">
          {keyButton("Esc", "\u001b")}{keyButton("Tab", "\t")}
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-pressed={modifier === "ctrl"} onPointerDown={(event) => event.preventDefault()} onClick={() => setModifier(modifier === "ctrl" ? null : "ctrl")}>Ctrl</button>
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-pressed={modifier === "alt"} onPointerDown={(event) => event.preventDefault()} onClick={() => setModifier(modifier === "alt" ? null : "alt")}>Alt</button>
          {keyButton("↑", "\u001b[A")}{keyButton("↓", "\u001b[B")}{keyButton("←", "\u001b[D")}{keyButton("→", "\u001b[C")}
          {keyButton("|", "|")}
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" style={{ position: "sticky", right: 0, background: "var(--panel)" }} aria-label="Ряд символов" aria-pressed={symbols}
            onPointerDown={(event) => event.preventDefault()} onClick={() => {
              try { localStorage.setItem("goi-symbols", symbols ? "hidden" : "show"); } catch {}
              setSymbols(!symbols);
            }}>Ещё</button>
        </div>
        {symbols && <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Символы и команды">
          {keyButton("Home", "\x1b[H")}{keyButton("End", "\x1b[F")}{keyRow.map((key) => keyButton(key, key))}
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-expanded={keySettingsOpen}
            onPointerDown={(event) => event.preventDefault()} onClick={() => setKeySettingsOpen((open) => !open)} data-testid="terminal-key-settings">Настроить ряд</button>
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" onPointerDown={(event) => event.preventDefault()}
            onClick={async () => {
              const shell = terminal.current;
              const generation = latestGeneration.current[active];
              const valid = () => terminal.current === shell && shell?.connected() && generation === latestGeneration.current[active];
              try {
                const text = await navigator.clipboard.readText();
                if (valid()) pasteText(text);
              }
              catch { if (valid()) { capturePasteTarget(active); setClipboardError(true); setConfirmPaste(false); setEditorOpen(true); } }
            }} disabled={(generations[active] ?? 0) <= 0}>Вставить</button>
          {keyButton("Ctrl+C", "\u0003")}{keyButton("Ctrl+D", "\u0004")}{keyButton("Ctrl+R", "\u0012")}
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-label="Скрыть клавиатуру" onPointerDown={(event) => event.preventDefault()} onClick={() => { terminal.current?.blur(); setKeyboardActive(false); }}>⌨︎</button>
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-label="Уменьшить шрифт" onPointerDown={(event) => event.preventDefault()} onClick={() => terminal.current?.font(-1)}>A−</button>
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" aria-label="Увеличить шрифт" onPointerDown={(event) => event.preventDefault()} onClick={() => terminal.current?.font(1)}>A+</button>
          <button type="button" className="btn min-h-10 shrink-0 px-3 text-sm" data-testid="terminal-editor-open" onPointerDown={(event) => event.preventDefault()} onClick={() => { capturePasteTarget(active); setConfirmPaste(false); setClipboardError(false); setEditorOpen(true); }}>Черновик
          </button>
        </div>}
        {keySettingsOpen && <div className="flex flex-wrap gap-2 border-t border-[var(--border)] px-2 py-2 text-xs" aria-label="Настройка ряда клавиш">
          {keyChoices.map((key) => <label key={key} className="flex min-h-9 items-center gap-1 rounded border border-[var(--border)] px-2">
            <input type="checkbox" checked={keyRow.includes(key)} onChange={(event) => setKeyRow((current) => event.target.checked ? [...current, key] : current.filter((value) => value !== key))} />
            {key}
          </label>)}
        </div>}
      </div>}
      {editorOpen && <div className="fixed inset-x-0 top-[var(--visual-viewport-top)] z-50 flex h-[var(--visual-viewport-height)] items-end justify-center bg-black/50 p-3 sm:items-center" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditorOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="terminal-editor-title" className="panel max-h-full w-full max-w-2xl overflow-y-auto p-4" data-testid="terminal-editor">
          <h2 id="terminal-editor-title" className="mb-2 font-semibold">Черновик · терминал {active}</h2>
          {clipboardError && <p>Вставьте текст в поле системной командой.</p>}
          <textarea ref={draftField} autoComplete="off" autoFocus value={draft} onChange={(event) => { setDraft(event.target.value); setConfirmPaste(false); }} rows={6} spellCheck={false} autoCorrect="off" autoCapitalize="off" className="w-full resize-y rounded border border-[var(--border)] bg-inset p-3 font-mono text-sm" aria-label="Текст команды" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn px-2 py-1 text-xs" onClick={undoDraft} disabled={!(undoStacks[active]?.length)}>Отменить правку</button>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => moveDraftCursor(-1)}>← Слово</button>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => moveDraftCursor(1)}>Слово →</button>
          </div>
          {confirmPaste && <><pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all">{visibleControls(draft)}</pre><p className="mt-2 text-sm" role="alert">Текст содержит перевод строки или управляющий символ. Проверьте содержимое: оно может выполнить команды или управлять терминалом. Вставить в терминал {active}?</p></>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => { setEditorOpen(false); setConfirmPaste(false); setConfirmTarget(null); confirmTargetRef.current = null; }}>Отмена</button>
            <button type="button" className="btn btn-primary" data-testid="terminal-editor-submit" onClick={() => {
              if (!confirmPaste && requiresPasteConfirmation(draft)) { capturePasteTarget(active); setConfirmPaste(true); return; }
              const target = confirmTarget;
              if (confirmPaste && (!target || target.tty !== active || target.generation !== latestGeneration.current[active])) { setConfirmPaste(false); setConfirmTarget(null); confirmTargetRef.current = null; return; }
              if (!terminal.current?.insert(draft)) { setConfirmPaste(false); return; }
              setEditorOpen(false); setConfirmPaste(false); setConfirmTarget(null); confirmTargetRef.current = null;
            }} disabled={!draft || (generations[active] ?? 0) <= 0}>Вставить</button>
          </div>
        </section>
      </div>}
    </div>
  );
}
