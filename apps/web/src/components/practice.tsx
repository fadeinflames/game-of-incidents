"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WarmupGrade, WarmupQuestion, WarmupTask } from "@/lib/warmups";
import "./practice.css";

type WarmupItem = WarmupTask & { step: number; variant: string; review: string | null; correct: number; answered: number };
type Question = WarmupQuestion & { step: number; scenario?: { slug: string; title: string } };
type Feedback = WarmupGrade & { queued: boolean; needsNewVariant: boolean; independent: boolean; selected: string[] };
type Envelope<T> = { version: 1; data: T };
type Submission = { id: string; variant: string; step: number; revision: number; submissionId: string; selected: string[] };

export function Practice() {
  const [items, setItems] = useState<WarmupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingQuestion, setLoadingQuestion] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const pending = useRef<Submission | null>(null);
  const request = useRef(0);
  const questionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!question) return;
    questionRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [question]);

  const loadItems = useCallback(async (): Promise<WarmupItem[] | null> => {
    setLoading(true);
    setLoadError(false);
    const seq = ++request.current;
    try {
      const response = await fetch("/api/v1/warmups", { cache: "no-store" });
      if (!response.ok) throw new Error("warmups list unavailable");
      const body = await response.json() as Envelope<{ items: WarmupItem[] }>;
      if (seq === request.current) setItems(body.data.items);
      return body.data.items;
    } catch {
      if (seq === request.current) setLoadError(true);
      return null;
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void loadItems(); }, [loadItems]);

  const openQuestion = useCallback(async (task: WarmupItem, variant = task.variant) => {
    if (sending) return;
    setQuestion(null);
    setLoadingQuestion(true);
    setFeedback(null);
    setSelected([]);
    setSubmitError(null);
    setStale(false);
    pending.current = null;
    const seq = ++request.current;
    try {
      const url = `/api/v1/warmups?id=${encodeURIComponent(task.id)}&variant=${encodeURIComponent(variant)}`;
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("question unavailable");
      const body = await response.json() as Envelope<{ question: Question }>;
      if (seq === request.current) setQuestion(body.data.question);
    } catch {
      if (seq === request.current) setSubmitError("Не удалось загрузить задачу. Попробуйте ещё раз.");
    } finally {
      if (seq === request.current) setLoadingQuestion(false);
    }
  }, [sending]);

  function choose(id: string, multiple: boolean, groupIds: string[]) {
    setSelected((current) => multiple
      ? current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
      : current.includes(id) ? current.filter((value) => value !== id) : [...current.filter((value) => !groupIds.includes(value)), id]);
  }

  async function submit(retry = false) {
    if (!question || sending) return;
    const body = retry && pending.current ? pending.current : {
      id: question.id,
      variant: question.variant,
      step: question.step,
      revision: question.revision,
      submissionId: crypto.randomUUID(),
      selected,
    };
    pending.current = body;
    setSending(true);
    setSubmitError(null);
    try {
      const response = await fetch("/api/v1/warmups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status === 409) {
        pending.current = null;
        setStale(true);
        setQuestion(null);
        const refreshedItems = await loadItems();
        const refreshedTask = refreshedItems?.find((item) => item.id === body.id);
        if (refreshedTask) {
          await openQuestion(refreshedTask, refreshedTask.variant);
          setStale(true);
        }
        return;
      }
      if (!response.ok) throw new Error("answer unavailable");
      const envelope = await response.json() as Envelope<{ feedback: Feedback }>;
      pending.current = null;
      setFeedback(envelope.data.feedback);
      await loadItems();
    } catch {
      setSubmitError("Ответ не подтверждён. Нажмите «Повторить отправку», чтобы повторить тот же запрос.");
    } finally {
      setSending(false);
    }
  }

  const queueFirst = items.find((item) => item.review !== null);
  const completed = items.reduce((sum, item) => sum + item.correct, 0);
  const answered = items.reduce((sum, item) => sum + item.answered, 0);
  const recommended = [...items].sort((a, b) => {
    if ((a.answered === 0) !== (b.answered === 0)) return a.answered === 0 ? -1 : 1;
    return a.correct - b.correct || a.answered - b.answered || a.id.localeCompare(b.id);
  })[0];
  const evidence = new Set(feedback?.evidence ?? []);
  const highlightedOptions = new Set(feedback?.expected ?? []);
  const selectedLineIds = new Set(question?.lines.filter((line) => (line.optionId && selected.includes(line.optionId)) || question.groups.some((group) => group.options.some((option) => selected.includes(option.id) && option.rows?.includes(line.id)))).map((line) => line.id) ?? []);
  const pairComplete = question?.type !== "pair" || question.groups.every((group) => group.options.some((option) => selected.includes(option.id)));
  const canSubmit = selected.length > 0 && pairComplete && !sending && !pending.current;
  const expectedLabels = feedback && question ? feedback.expected.map((id) => question.groups.flatMap((group) => group.options).find((option) => option.id === id)?.label ?? id) : [];

  return (
    <section className="practice panel my-4 p-3 sm:p-4" aria-label="Разминки">
      {!question ? loadingQuestion ? <p role="status" className="text-sm">Открываем разминку…</p> : <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--accent)" }}>Разминка · 2–5 мин</p>
          {recommended && <h2 className="mt-1 text-base font-semibold">{recommended.title}</h2>}
          <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>Учебные данные · без стенда</p>
          {!loading && !loadError && <p className="mt-1 text-xs" style={{ color: "var(--muted)" }} data-testid="practice-progress">Самостоятельно решено {completed} новых вариантов · всего {answered} попыток</p>}
          {queueFirst && <p className="mt-1 text-xs" data-testid="practice-queue">К повторению: {queueFirst.title}</p>}
          {loadError && <p className="mt-1 text-xs" role="alert">Не удалось загрузить разминки. Обычные сценарии доступны.</p>}
          {!question && submitError && <p className="mt-1 text-xs" role="alert">{submitError}</p>}
          {stale && !question && <p className="mt-1 text-xs" role="status">Версия задачи обновлена. Выберите разминку ещё раз.</p>}
          {!loading && !loadError && <details className="mt-2">
            <summary className="btn inline-flex min-h-9 cursor-pointer items-center px-2 py-1 text-xs">Выбрать навык</summary>
            <ul className="mt-2 flex flex-wrap gap-2" aria-label="Выбрать разминку">
              {items.map((item) => <li key={item.id}>
                <button type="button" className="btn px-2 py-1 text-left text-xs" onClick={() => void openQuestion(item)} disabled={sending} data-testid={`practice-task-${item.id}`}>
                  {item.skill} · {item.minutes} мин · самостоятельно {item.correct} · ответов {item.answered}
                </button>
              </li>)}
            </ul>
          </details>}
        </div>
        <div className="flex flex-wrap gap-2">
          {queueFirst && <button className="btn" type="button" onClick={() => void openQuestion(queueFirst)} data-testid="practice-repeat-first">Повторить</button>}
          <button className="btn btn-primary" type="button" disabled={loading || loadError || !recommended || sending}
            onClick={() => { if (recommended) void openQuestion(recommended); }} data-testid="practice-start">
            {loading ? "Загружаем…" : "Начать разминку"}
          </button>
          {loadError && <button type="button" className="btn" onClick={() => void loadItems()} data-testid="practice-retry-list">Повторить загрузку</button>}
        </div>
      </div> : <div ref={questionRef} className="min-w-0 scroll-mt-32">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs" style={{ color: "var(--accent)" }}>Учебные данные · без стенда · {question.minutes} мин</p>
            <h2 className="text-base font-semibold">{question.title}</h2>
            <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>{question.prompt}</p>
          </div>
          <button type="button" className="btn px-3 py-1 text-sm" disabled={sending} onClick={() => { setQuestion(null); setFeedback(null); pending.current = null; }} data-testid="practice-close">К разминкам</button>
        </div>
        <p className="mb-2 text-xs" style={{ color: "var(--muted)" }} data-testid={`practice-variant-${question.variant}`}>Вариант {question.variant === "a" ? "1" : "2"} · шаг {question.step}</p>
        {stale && <p className="mb-2 rounded border border-[var(--border)] p-2 text-sm" role="status">Версия задачи обновилась. Вопрос и шаг перечитаны, ответ сброшен.</p>}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,0.8fr)]">
          <div className="min-w-0 space-y-3">
            {question.lines.length > 0 && <pre className="practice-data min-w-0 overflow-x-auto rounded border border-[var(--border)] p-3 text-xs sm:text-sm">
              {question.lines.map((line) => {
                const marked = evidence.has(line.id) || selectedLineIds.has(line.id);
                const option = question.groups.flatMap((group) => group.options).find((candidate) => candidate.id === line.optionId);
                return <span key={line.id} data-testid={`practice-line-${line.id}`} data-evidence={evidence.has(line.id) || undefined} className={`${marked ? "practice-evidence" : "block"} ${option ? "cursor-pointer" : ""}`}>
                  {option ? <button type="button" data-testid={`practice-line-choice-${line.id}`} className="w-full text-left" disabled={!!feedback || sending || !!pending.current} aria-pressed={selected.includes(option.id)} onClick={() => choose(option.id, true, [])}>{line.text}</button> : line.text}{evidence.has(line.id) && <span className="ml-1" aria-label="Подтверждение">✓</span>}
                </span>;
              })}
            </pre>}
            {question.groups.map((group, groupIndex) => <fieldset key={`${group.label}-${groupIndex}`} className="space-y-1">
              <legend className="mb-1 text-sm font-semibold">{group.label}</legend>
              {group.options.map((option) => {
                const checked = selected.includes(option.id);
                const optionEvidence = question.lines.some((line) => line.optionId === option.id || option.rows?.includes(line.id));
                const correct = highlightedOptions.has(option.id);
                return <label key={option.id} data-testid={`practice-option-${option.id}`} className={`practice-option flex min-h-10 items-center gap-2 rounded border px-3 py-2 text-sm ${correct ? "practice-correct" : ""}`}>
                  <input type={question.type === "multiple" ? "checkbox" : "radio"} name={`practice-${question.id}-${groupIndex}`} checked={checked} disabled={!!feedback || sending || !!pending.current}
                    onChange={() => choose(option.id, question.type === "multiple", group.options.map((entry) => entry.id))} />
                  <span>{option.label}</span>
                  {optionEvidence && evidence.size > 0 && correct && <span className="ml-auto text-xs">● Подтверждено строкой</span>}
                </label>;
              })}
            </fieldset>)}
          </div>
          <div className="flex flex-col gap-2">
            {submitError && <p className="rounded border p-2 text-sm" role="alert">{submitError}</p>}
            {stale && <p className="rounded border p-2 text-sm" role="status">Версия задачи обновилась. Задача перечитана; выберите ответ заново.</p>}
            {!feedback ? <button type="button" className="btn btn-primary self-start" disabled={!canSubmit}
              onClick={() => void submit()} data-testid="practice-submit">{sending ? "Проверяем…" : "Ответить"}</button>
              : <div className="practice-feedback rounded border p-3" role="status" data-testid="practice-feedback">
                <h3 className="font-semibold">{feedback.correct ? "Верно" : "Проверьте выбранные данные"}</h3>
                <p className="mt-1 text-sm">{feedback.explanation}</p>
                <p className="mt-2 text-sm"><strong>Правильный ответ:</strong> {expectedLabels.join(" · ") || "не указан"}</p>
                {feedback.queued && <p className="mt-2 text-xs">{feedback.needsNewVariant ? "Оба примера разобраны. Для самостоятельного зачёта нужен новый вариант." : "Навык в очереди «Повторить»."}</p>}
                {feedback.independent && <p className="mt-2 text-xs">Ответ принят как самостоятельный.</p>}
                {question.scenario && <Link className="btn mt-3 inline-flex" href={`/scenarios/${encodeURIComponent(question.scenario.slug)}`} data-testid="practice-scenario-link">Открыть сценарий: {question.scenario.title}</Link>}
                <button type="button" className="btn mt-3 ml-2" onClick={() => { const other = question.variant === "a" ? "b" : "a"; const item = items.find((entry) => entry.id === question.id) ?? { ...question, variant: other, review: null, correct: 0, answered: 0 }; void openQuestion(item, other); }} data-testid="practice-other-example">Другой пример</button>
              </div>}
            {pending.current && submitError && <button type="button" className="btn self-start" disabled={sending} onClick={() => void submit(true)} data-testid="practice-retry-submit">Повторить отправку</button>}
          </div>
        </div>
      </div>}
    </section>
  );
}
