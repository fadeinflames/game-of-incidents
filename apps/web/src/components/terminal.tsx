"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { TERMINAL_MIN_CONTRAST, TERMINAL_THEME } from "@/lib/terminal-theme";
import { findScrollbackMatch } from "@/lib/terminal-scrollback";
import {
  closeReason,
  isDoubleEscape,
  MAX_RECONNECTS,
  nextAttempt,
  PING_INTERVAL_MS,
  pingUnanswered,
  reconnectDelayMs,
  shouldReconnect,
  statusText,
  sessionCanResume,
  isCurrentAttempt,
  tokenRefusalIsFinal,
  type LinkStatus,
} from "@/lib/terminal-link";

/** a dim line inside the terminal itself: it is what a screen reader in screen-reader mode reads out, and what stays in the scrollback */
const notice = (text: string) => `\r\n\x1b[33m[${text}]\x1b[0m\r\n`;

export type TerminalHandle = { focus(): void; blur(): void; key(data: string): void; connected(): boolean; insert(text: string): boolean; font(delta: number): void; selectedText(): string };

export function Terminal({ sessionId, wsBase, tabId, onExit, ref, screenReader, onToggleScreenReader, keyboardActive, inputModifier, onModifierConsumed, onGeneration }: {
  sessionId: string;
  wsBase: string;
  tabId: number;
  /** Where the focus goes on a double Escape; returns false when it has nowhere to go. */
  onExit: () => boolean;
  ref?: Ref<TerminalHandle>;
  screenReader: boolean;
  onToggleScreenReader: () => void;
  keyboardActive: boolean;
  inputModifier: "ctrl" | "alt" | null;
  onModifierConsumed: () => void;
  onGeneration: (tabId: number, generation: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const exitRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<LinkStatus>("connecting");
  const [attemptShown, setAttemptShown] = useState(0);
  const [reading, setReading] = useState(false);
  const [newOutput, setNewOutput] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searchMessage, setSearchMessage] = useState("");
  const readingRef = useRef(false);
  const screenReaderRef = useRef(screenReader);
  const modifierRef = useRef(inputModifier);
  const consumedRef = useRef(onModifierConsumed);

  useEffect(() => {
    screenReaderRef.current = screenReader;
    if (termRef.current) termRef.current.options.screenReaderMode = screenReader;
  }, [screenReader]);
  useEffect(() => {
    modifierRef.current = inputModifier;
    consumedRef.current = onModifierConsumed;
  }, [inputModifier, onModifierConsumed]);

  useImperativeHandle(ref, () => ({
    focus() {
      if (termRef.current) termRef.current.focus();
      else hostRef.current?.focus();
    },
    blur() {
      termRef.current?.blur();
    },
    key(data) {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "input", data }));
      termRef.current?.focus();
    },
    connected() { return wsRef.current?.readyState === WebSocket.OPEN; },
    insert(text) {
      if (wsRef.current?.readyState !== WebSocket.OPEN || !termRef.current) return false;
      modifierRef.current = null;
      consumedRef.current();
      termRef.current.paste(text);
      termRef.current?.focus();
      return true;
    },
    selectedText() {
      return termRef.current?.getSelection() ?? "";
    },
    font(delta) {
      const term = termRef.current;
      if (!term) return;
      term.options.fontSize = Math.max(10, Math.min(24, (term.options.fontSize ?? 14) + delta));
      fitRef.current?.fit();
    },
  }), []);

  // the link's own bookkeeping; none of it is rendered, so refs
  const attemptRef = useRef(0);
  // numbers the calls of connect(): a call that finds a newer one started while it waited for the token gives up
  const connectSeq = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedAt = useRef<number | null>(null);
  const lastFrameAt = useRef(0);
  const pingSentAt = useRef<number | null>(null);
  const lastEscape = useRef<number | null>(null);
  const onExitRef = useRef(onExit);
  useEffect(() => {
    onExitRef.current = onExit;
  });
  // ends whichever link is current: the heartbeat calls it for a link that went silent
  const dropRef = useRef<((code: number) => void) | null>(null);

  const clearRetry = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  // `auto`: a retry the terminal makes by itself; the button starts a fresh chain of attempts
  const connect = useCallback(
    async (auto = false) => {
      const term = termRef.current;
      if (!term) return;
      clearRetry();
      const seq = ++connectSeq.current;
      onGeneration(tabId, -seq);
      const stale = () => termRef.current !== term || !isCurrentAttempt(seq, connectSeq.current);
      if (!auto) {
        attemptRef.current = 0;
        setAttemptShown(0);
      }
      const previous = wsRef.current;
      wsRef.current = null; // its late events are ignored: they belong to a link that is gone
      previous?.close();
      setStatus(auto ? "reconnecting" : "connecting");

      // a failed attempt of the chain is retried with a growing pause, up to MAX_RECONNECTS in a row
      const retryLater = (livedMs: number) => {
        const n = nextAttempt(attemptRef.current, livedMs);
        if (n > MAX_RECONNECTS) {
          setStatus("disconnected");
          term.write(notice("не удалось восстановить связь, нажми «Переподключить»"));
          return;
        }
        attemptRef.current = n;
        setAttemptShown(n);
        setStatus("reconnecting");
        retryTimer.current = setTimeout(() => void connect(true), reconnectDelayMs(n, Math.random()));
      };

      let token: string;
      try {
        if (auto) {
          const state = await fetch(`/api/sessions/${sessionId}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
          if (stale()) return;
          if (!state.ok) {
            if (tokenRefusalIsFinal(state.status)) {
              setStatus("disconnected");
              term.write(notice("попытка больше не активна; терминал не переподключён"));
              return;
            }
            retryLater(0);
            return;
          }
          const session = await state.json() as { status?: unknown };
          if (stale()) return;
          if (!sessionCanResume(session.status)) {
            setStatus("disconnected");
            term.write(notice("попытка завершена; терминал не переподключён"));
            return;
          }
        }
        const r = await fetch(`/api/sessions/${sessionId}/terminal-token`, { method: "POST", signal: AbortSignal.timeout(15_000) });
        if (stale()) return; // the terminal was closed, or the button started a newer attempt, while the token was being fetched
        if (!r.ok) {
          // not signed in, or the session is no longer running: asking again will not help
          if (tokenRefusalIsFinal(r.status) || !auto) setStatus("error");
          else retryLater(0);
          return;
        }
        ({ token } = (await r.json()) as { token: string });
      } catch {
        if (stale()) return;
        if (auto) retryLater(0);
        else setStatus("error");
        return;
      }
      if (stale()) return; // no socket for a view that is gone
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${wsBase.replace(/^http/, "ws")}/ws/term/${sessionId}?token=${encodeURIComponent(token)}`);
      } catch {
        setStatus("error");
        return;
      }
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      openedAt.current = null;

      // one place for every way a link ends (a close event, a ping nobody answered), whichever comes first
      const dropped = (code: number) => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        onGeneration(tabId, -seq);
        pingSentAt.current = null;
        try {
          ws.close();
        } catch {}
        const lived = openedAt.current === null ? 0 : Date.now() - openedAt.current;
        openedAt.current = null;
        if (!shouldReconnect(code)) {
          setStatus("disconnected");
          term.write(notice(closeReason(code)));
          return;
        }
        if (lived > 0) term.write(notice(closeReason(code) + ", переподключаемся"));
        retryLater(lived);
      };
      dropRef.current = dropped;

      let firstOutput = true;
      ws.onopen = () => {
        if (!stale()) onGeneration(tabId, seq);
        if (wsRef.current !== ws) return;
        openedAt.current = Date.now();
        lastFrameAt.current = Date.now();
        pingSentAt.current = null;
        setStatus("connected");
        fitRef.current?.fit();
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        if (auto) term.write(notice("соединение восстановлено, открыта новая оболочка"));
        if (!auto && !matchMedia("(pointer: coarse)").matches && (document.activeElement === document.body || hostRef.current?.contains(document.activeElement))) term.focus();
        setTimeout(() => {
          fitRef.current?.fit();
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }, 250);
      };
      ws.onmessage = (ev) => {
        if (wsRef.current !== ws) return;
        lastFrameAt.current = Date.now(); // a pong or output: either proves the link is alive
        if (typeof ev.data === "string") return; // control frames (pong)
        // A slow docker exec may still be opening when the initial resize arrives.
        if (firstOutput && ws.readyState === WebSocket.OPEN) {
          firstOutput = false;
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
        if (readingRef.current) setNewOutput(true);
        term.write(new Uint8Array(ev.data as ArrayBuffer));
      };
      ws.onclose = (ev) => dropped(ev.code);
      // an error is always followed by a close with a code; that is where it is handled
      ws.onerror = () => {};
    },
    [sessionId, wsBase, tabId, clearRetry, onGeneration],
  );

  useEffect(() => {
    let disposed = false;
    // assigned inside the async setup, released by the synchronous cleanup below (a cleanup returned from the async function would be dropped)
    let ro: ResizeObserver | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    let refit: (() => void) | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const [{ Terminal: XTerminal }, { FitAddon: Fit }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (disposed || !hostRef.current) return;
      // the labels xterm gives the screen reader are English by default
      XTerminal.strings.promptLabel = "Ввод в терминал. Чтобы выйти из терминала, дважды нажми Escape";
      XTerminal.strings.tooMuchOutput = "Слишком много вывода, чтобы зачитать его целиком";
      const term = new XTerminal({
        cursorBlink: true,
        fontSize: 14,
        // the stack of the brief's code blocks (globals.css), so the two read alike
        fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "ui-monospace, Menlo, Consolas, monospace",
        theme: TERMINAL_THEME,
        // whatever a program draws in 256 or true colour is lifted to the same contrast as the palette
        minimumContrastRatio: TERMINAL_MIN_CONTRAST,
        scrollback: 5000, // long `describe` / `logs` outputs stay reachable
        // off by default (it costs speed); the person switches it on in the title bar
        screenReaderMode: screenReaderRef.current,
      });
      const fit = new Fit();
      term.loadAddon(fit);
      term.open(hostRef.current);
      term.onScroll((position) => {
        const hold = position < term.buffer.active.baseY;
        readingRef.current = hold;
        setReading(hold);
        if (!hold) setNewOutput(false);
      });
      term.textarea?.setAttribute("autocorrect", "off");
      term.textarea?.setAttribute("autocapitalize", "off");
      term.textarea?.setAttribute("autocomplete", "off");
      term.textarea?.setAttribute("spellcheck", "false");
      fit.fit();
      termRef.current = term;
      fitRef.current = fit;
      // Tab belongs to the shell, so the keyboard needs another way out (WCAG 2.1.2): a double Escape. The first Escape
      // still reaches the shell (vim and readline use it), the second one is swallowed and moves the focus away.
      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== "keydown" || ev.key !== "Escape") return true;
        const now = Date.now();
        if (!isDoubleEscape(lastEscape.current, now)) {
          lastEscape.current = now;
          return true;
        }
        lastEscape.current = null;
        if (!onExitRef.current?.()) exitRef.current?.focus();
        return false;
      });
      // the first fit may run with a fallback font: measure again once fonts are in and after layout settles
      let fitFrame: number | null = null;
      refit = () => {
        if (fitFrame !== null) cancelAnimationFrame(fitFrame);
        fitFrame = requestAnimationFrame(() => {
          fitFrame = null;
          if (!disposed && hostRef.current?.clientHeight) fit.fit();
        });
      };
      document.fonts?.ready.then(refit).catch(() => {});
      setTimeout(refit, 300);
      window.addEventListener("resize", refit);
      window.visualViewport?.addEventListener("resize", refit);
      term.onData((data) => {
        const modifier = modifierRef.current;
        if (modifier) {
          modifierRef.current = null;
          if (modifier === "ctrl" && /^[a-z]$/i.test(data)) data = String.fromCharCode(data.toUpperCase().charCodeAt(0) - 64);
          else if (modifier === "alt") data = `\u001b${data}`;
          consumedRef.current();
        }
        const ws = wsRef.current;
        if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "input", data }));
      });
      term.onResize(({ cols, rows }) => {
        if (cols < 1 || rows < 1) return;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          const ws = wsRef.current;
          if (!disposed && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols, rows }));
        }, 120);
      });
      // fit only when the host box actually changed: xterm re-rendering must not re-trigger the observer
      let last = { w: 0, h: 0 };
      ro = new ResizeObserver((entries) => {
        const box = entries[0]?.contentRect;
        if (!box) return;
        const w = Math.round(box.width);
        const h = Math.round(box.height);
        if (w === last.w && h === last.h) return;
        if (!w || !h) return;
        last = { w, h };
        refit?.();
      });
      ro.observe(hostRef.current);
      // heartbeat: a ping every interval; a link whose previous ping got no answer at all is dropped and retried
      ping = setInterval(() => {
        const ws = wsRef.current;
        if (ws?.readyState !== WebSocket.OPEN) return;
        if (pingUnanswered(pingSentAt.current, lastFrameAt.current)) {
          dropRef.current?.(1006);
          return;
        }
        pingSentAt.current = Date.now();
        ws.send(JSON.stringify({ type: "ping" }));
      }, PING_INTERVAL_MS);
      await connect();
    })();
    return () => {
      disposed = true;
      onGeneration(tabId, -connectSeq.current);
      clearRetry();
      ro?.disconnect();
      clearTimeout(resizeTimer);
      if (ping) clearInterval(ping);
      if (refit) window.removeEventListener("resize", refit);
      if (refit) window.visualViewport?.removeEventListener("resize", refit);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
      termRef.current?.dispose();
      termRef.current = null;
    };
  }, [connect, clearRetry, onGeneration, tabId]);

  function moveToMatch(direction: 1 | -1) {
    const term = termRef.current;
    const query = search.trim();
    if (!term || !query) return;
    const buffer = term.buffer.active;
    const total = buffer.baseY + term.rows;
    const lines = Array.from({ length: total }, (_, line) => buffer.getLine(line)?.translateToString(true) ?? "");
    const current = buffer.viewportY;
    const next = findScrollbackMatch(lines, query, current, direction);
    if (next === null) { setSearchMessage("Совпадений нет"); return; }
    const matches = lines.flatMap((line, index) => line.includes(query) ? [index] : []);
    term.scrollToLine(next);
    term.select(lines[next].indexOf(query), next, query.length);
    setSearchMessage(`${matches.indexOf(next) + 1} из ${matches.length}`);
  }

  const retrying = status === "reconnecting" || status === "connecting";
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3 py-1.5 text-xs" style={{ color: "var(--muted)" }}>
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={"h-2 w-2 shrink-0 rounded-full " + (retrying ? "animate-pulse" : "")}
            style={{ background: status === "connected" ? "var(--ok)" : retrying ? "var(--accent)" : "var(--bad)" }}
          />
          <span data-testid="terminal-status" role="status">{statusText(status, attemptShown)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn px-2 py-0.5 text-xs" aria-expanded={searchOpen}
            onMouseDown={event => event.preventDefault()} onClick={() => { setSearchOpen((open) => !open); setSearchMessage(""); }} data-testid="terminal-search-toggle">Поиск</button>
          <button
            type="button"
            className="btn px-2 py-0.5 text-xs"
            aria-pressed={screenReader}
            onClick={() => { onToggleScreenReader(); termRef.current?.focus(); }}
            title="Выводит текст терминала в виде, который читает скринридер. Работает медленнее"
            data-testid="terminal-sr"
          >
            Режим для скринридера
          </button>
          {status !== "connected" && status !== "connecting" && (
            <button className="btn px-2 py-0.5 text-xs" onClick={() => void connect()}>
              Переподключить
            </button>
          )}
        </span>
      </div>
      {searchOpen && <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-1.5 text-xs">
        <input aria-label="Поиск в выводе терминала" value={search} onChange={(event) => { setSearch(event.target.value); setSearchMessage(""); }}
          onKeyDown={(event) => { if (event.key === "Enter") moveToMatch(event.shiftKey ? -1 : 1); if (event.key === "Escape") setSearchOpen(false); }}
          className="min-w-0 flex-1 rounded border border-[var(--border)] bg-inset px-2 py-1 text-[var(--text)]" />
        <button type="button" className="btn px-2 py-1" aria-label="Предыдущее совпадение" onClick={() => moveToMatch(-1)}>↑</button>
        <button type="button" className="btn px-2 py-1" aria-label="Следующее совпадение" onClick={() => moveToMatch(1)}>↓</button>
        <span aria-live="polite" className="min-w-14">{searchMessage}</span>
      </div>}
      {/* In the stacked layout xterm's fitted rows must not grow the box that FitAddon measures. */}
      {/* FitAddon reads the entire host box. Keep padding outside it so the last row fits. */}
      <div className={`flex min-h-[460px] flex-1 bg-inset p-2 max-lg:[contain:size] lg:min-h-0 ${keyboardActive ? "max-lg:!min-h-0" : ""}`}>
        <div ref={hostRef} tabIndex={-1} className="min-w-0 flex-1" data-testid="terminal" />
      </div>
      {reading && <button type="button" className="btn btn-primary absolute bottom-12 left-1/2 z-10 -translate-x-1/2 px-3 py-1 text-xs"
        onClick={() => { termRef.current?.scrollToBottom(); readingRef.current = false; setReading(false); setNewOutput(false); }} data-testid="terminal-new-output">
        {newOutput ? "К новым строкам ↓" : "Вернуться к последней строке ↓"}
      </button>}
      <div ref={exitRef} tabIndex={-1} className="hidden border-t border-[var(--border)] px-3 py-1 text-[11px] lg:block" style={{ color: "var(--muted)" }}>
        Tab в терминале уходит в оболочку. Чтобы выйти с клавиатуры, дважды нажми Esc.
      </div>
    </div>
  );
}
