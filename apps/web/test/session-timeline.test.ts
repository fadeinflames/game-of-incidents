import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionTimeline } from "@/components/session-timeline";
import { projectSessionTimeline } from "@/lib/session-timeline";

const start = new Date("2026-12-10T10:00:00.000Z");

describe("session timeline projection", () => {
  it("keeps the final check before completion even when the audit insert is later", () => {
    const result = projectSessionTimeline([
      { kind: "incident", payload: { state: "constructor" }, createdAt: start },
      { kind: "check", payload: { passed: true }, createdAt: new Date(start.getTime() + 10500) },
    ], start, new Date(start.getTime() + 10000));
    expect(result.map(({ kind, offsetSeconds }) => [kind, offsetSeconds])).toEqual([["check", 10], ["finished", 10]]);
  });

  it("keeps only safe summaries for recognized events and adds completion from finishedAt", () => {
    const result = projectSessionTimeline([
      { kind: "status", payload: { to: "RUNNING", reason: "secret detail" }, createdAt: start },
      { kind: "status", payload: { to: "FAILED", reason: "private error" }, createdAt: new Date(start.getTime() + 1_000) },
      { kind: "hint", payload: { level: 4, penalty: 20, text: "private hint" }, createdAt: new Date(start.getTime() + 2_000) },
      { kind: "hint", payload: { level: 99 }, createdAt: new Date(start.getTime() + 3_000) },
      { kind: "check", payload: { passed: true, detail: "grader output" }, createdAt: new Date(start.getTime() + 4_000) },
      { kind: "check", payload: { passed: "yes" }, createdAt: new Date(start.getTime() + 5_000) },
      { kind: "incident", payload: { state: "route", title: "High latency", internal: "private" }, createdAt: new Date(start.getTime() + 6_000) },
      { kind: "incident", payload: { state: "firing", title: "https://private.internal/secret" }, createdAt: new Date(start.getTime() + 7_000) },
      { kind: "terminal", payload: { command: "private command" }, createdAt: new Date(start.getTime() + 8_000) },
      { kind: "error", payload: { message: "private stack trace" }, createdAt: new Date(start.getTime() + 9_000) },
    ], start, new Date(start.getTime() + 10_000));

    expect(result).toEqual([
      { kind: "ready", offsetSeconds: 0, label: "Стенд готов" },
      { kind: "hint", offsetSeconds: 2, label: "Открыта подсказка 4" },
      { kind: "check", offsetSeconds: 4, label: "Проверка пройдена" },
      { kind: "incident", offsetSeconds: 6, label: "Смена маршрута: High latency" },
      { kind: "incident", offsetSeconds: 7, label: "Сработал алерт" },
      { kind: "finished", offsetSeconds: 10, label: "Сессия завершена" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/secret|private|grader output|private command/);
    expect(projectSessionTimeline([], null, new Date())).toEqual([]);
  });

  it("caps the timeline at 100 entries including completion", () => {
    const events = Array.from({ length: 150 }, (_, index) => ({
      kind: "check",
      payload: { passed: index === 149 },
      createdAt: new Date(start.getTime() + index * 1_000),
    }));
    const result = projectSessionTimeline(events, start, new Date(start.getTime() + 150_000));
    expect(result).toHaveLength(100);
    expect(result[0].kind).toBe("ready");
    expect(result[1]).toMatchObject({ kind: "gap", label: expect.stringContaining("53") });
    expect(result.at(-2)).toEqual({ kind: "check", offsetSeconds: 149, label: "Проверка пройдена" });
    expect(projectSessionTimeline(events.slice(-100), start, new Date(start.getTime() + 150_000), 150)).toEqual(result);
    expect(result.at(-1)).toEqual({ kind: "finished", offsetSeconds: 150, label: "Сессия завершена" });
  });

  it("renders compact relative times in the finished session debrief", () => {
    const html = renderToStaticMarkup(createElement(SessionTimeline, {
      events: [
        { kind: "ready", offsetSeconds: 0, label: "Стенд готов" },
        { kind: "finished", offsetSeconds: 3661, label: "Сессия завершена" },
      ],
    }));
    expect(html).toContain('aria-label="Хронология сессии"');
    expect(html).toContain('+00:00');
    expect(html).toContain('+1:01:01');
    expect(html).toContain("Сессия завершена");
  });
});
