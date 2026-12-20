export type WarmupTask = {
  id: string;
  title: string;
  skill: string;
  minutes: number;
  revision: number;
  topic: string;
};

export type WarmupOption = { id: string; label: string; rows?: string[] };
export type WarmupGroup = { label: string; options: WarmupOption[] };
export type WarmupLine = { id: string; text: string; optionId?: string };
export type WarmupQuestion = WarmupTask & {
  variant: "a" | "b";
  type: "single" | "multiple" | "pair";
  lines: WarmupLine[];
  groups: WarmupGroup[];
  prompt: string;
};
export type WarmupGrade = {
  correct: boolean;
  expected: string[];
  explanation: string;
  evidence: string[];
};

export const tasks: WarmupTask[] = [
  { id: "traffic", title: "Где теряется трафик?", skill: "Метрики и доли", minutes: 3, revision: 1, topic: "network" },
  { id: "statuses", title: "Какие коды попадут в счётчик?", skill: "Чтение кода", minutes: 3, revision: 1, topic: "nginx" },
  { id: "selector", title: "Какой объект выбран?", skill: "Селекторы Kubernetes", minutes: 3, revision: 1, topic: "ingress" },
  { id: "attempts", title: "Что на самом деле считает запрос?", skill: "SQL и подсчёт попыток", minutes: 4, revision: 1, topic: "postgres" },
];

type Variant = Omit<WarmupQuestion, keyof WarmupTask | "variant"> & {
  answer: string[];
  answerExplanations: Record<string, string>;
  correctExplanation: string;
  evidence: string[];
};

const variants: Record<string, Partial<Record<"a" | "b", Variant>>> = {
  traffic: {
    a: {
      type: "single",
      prompt: "За один интервал каждый запрос попал ровно в одну зону. Какова доля ошибок у всего сервиса?",
      lines: [
        { id: "zone-a", text: "Зона A · 100 запросов · 50 ошибок" },
        { id: "zone-b", text: "Зона B · 9 900 запросов · 0 ошибок" },
      ],
      groups: [{ label: "Доля ошибок", options: [
        { id: "zone-half", label: "0,5 %" },
        { id: "equal-zones", label: "25 %" },
        { id: "zone-only", label: "50 %" },
      ] }],
      answer: ["zone-half"],
      correctExplanation: "Всего 10 000 запросов и 50 ошибок: 50 / 10 000 = 0,5 %. Доли зон нужно взвесить по числу запросов.",
      answerExplanations: {
        "equal-zones": "Зоны не равны по объёму: в A 100 запросов, в B 9 900. Среднее двух процентов придаёт маленькой зоне слишком большой вес.",
        "zone-only": "50 % — доля ошибок только в зоне A. У зоны B запросов намного больше и ошибок нет.",
      },
      evidence: ["zone-a", "zone-b"],
    },
    b: {
      type: "single",
      prompt: "За один интервал каждый запрос попал ровно в одну зону. Какова доля ошибок у всего сервиса?",
      lines: [
        { id: "zone-a", text: "Зона A · 9 900 запросов · 4 950 ошибок" },
        { id: "zone-b", text: "Зона B · 100 запросов · 0 ошибок" },
      ],
      groups: [{ label: "Доля ошибок", options: [
        { id: "zone-only", label: "50 %" },
        { id: "equal-zones", label: "25 %" },
        { id: "zone-large", label: "49,5 %" },
      ] }],
      answer: ["zone-large"],
      correctExplanation: "Сервис обработал 10 000 запросов, из них 4 950 завершились ошибкой: 4 950 / 10 000 = 49,5 %.",
      answerExplanations: {
        "equal-zones": "Равный вес зон здесь неверен: в A 9 900 запросов, а в B только 100.",
        "zone-only": "50 % — доля ошибок в зоне A. Для сервиса нужно включить и 100 запросов зоны B без ошибок.",
      },
      evidence: ["zone-a", "zone-b"],
    },
  },
  statuses: {
    a: {
      type: "multiple",
      prompt: "Коды каких ответов попадут в count при выполнении этого фрагмента?",
      lines: [
        { id: "code-init", text: "count = 0" },
        { id: "code-loop", text: "for status in [200, 429, 500, 503]:" },
        { id: "code-condition", text: "    if status > 500:" },
        { id: "code-increment", text: "        count += 1" },
      ],
      groups: [{ label: "Коды", options: [
        { id: "200", label: "200" },
        { id: "429", label: "429" },
        { id: "500", label: "500" },
        { id: "503", label: "503" },
      ] }],
      answer: ["503"],
      correctExplanation: "Сейчас условие строго `status > 500`, поэтому счётчик увеличится только для 503. Чтобы учесть все 5xx, нужна и нижняя граница 500 включительно, и верхняя граница 600 исключительно.",
      answerExplanations: {
        "503": "503 больше 500, поэтому эта строка проходит условие и увеличивает count.",
        "200": "200 меньше 500, поэтому условие `status > 500` для него ложно.",
        "429": "429 меньше 500, поэтому этот код не увеличивает счётчик.",
        "500": "500 не больше 500. Строгий знак `>` исключает саму нижнюю границу.",
      },
      evidence: ["code-condition", "code-increment"],
    },
    b: {
      type: "multiple",
      prompt: "Какие коды попадут в count при условии `500 <= status < 600`?",
      lines: [
        { id: "code-init", text: "count = 0" },
        { id: "code-loop", text: "for status in [404, 500, 502, 600]:" },
        { id: "code-condition", text: "    if 500 <= status < 600:" },
        { id: "code-increment", text: "        count += 1" },
      ],
      groups: [{ label: "Коды", options: [
        { id: "404", label: "404" },
        { id: "500", label: "500" },
        { id: "502", label: "502" },
        { id: "600", label: "600" },
      ] }],
      answer: ["500", "502"],
      correctExplanation: "Обе границы видны в условии: 500 включён, а 600 уже не меньше 600. Поэтому учитываются 500 и 502.",
      answerExplanations: {
        "404": "404 меньше нижней границы 500 и не проходит `500 <= status`.",
        "500": "500 включён нижней границей `500 <= status`.",
        "502": "502 находится между 500 и 600 и проходит обе части условия.",
        "600": "600 исключён строгой верхней границей `status < 600`.",
      },
      evidence: ["code-condition", "code-increment"],
    },
  },
  selector: {
    a: {
      type: "multiple",
      prompt: "Выбери строки, которые совпадают с селектором `app=shop,track=green`.",
      lines: [
        { id: "selector-header", text: "Объект   app     track" },
        { id: "selector-a", text: "A        shop    blue", optionId: "A" },
        { id: "selector-b", text: "B        shop    green", optionId: "B" },
        { id: "selector-c", text: "C        worker  green", optionId: "C" },
      ],
      groups: [{ label: "Объекты", options: [
        { id: "A", label: "A", rows: ["selector-a"] },
        { id: "B", label: "B", rows: ["selector-b"] },
        { id: "C", label: "C", rows: ["selector-c"] },
      ] }],
      answer: ["B"],
      correctExplanation: "У B совпали обе метки: `app=shop` и `track=green`.",
      answerExplanations: {
        A: "У A значение `track=blue`, а селектор требует `track=green`.",
        C: "У C значение `app=worker`, а селектор требует `app=shop`.",
        B: "B совпадает с обеими метками и должен быть выбран.",
      },
      evidence: ["selector-header", "selector-b"],
    },
    b: {
      type: "multiple",
      prompt: "Выбери все строки, которые совпадают с селектором `app=shop,track=green`.",
      lines: [
        { id: "selector-header", text: "Объект   app     track" },
        { id: "selector-a", text: "A        shop    green", optionId: "A" },
        { id: "selector-b", text: "B        shop    green", optionId: "B" },
        { id: "selector-c", text: "C        worker  green", optionId: "C" },
      ],
      groups: [{ label: "Объекты", options: [
        { id: "A", label: "A", rows: ["selector-a"] },
        { id: "B", label: "B", rows: ["selector-b"] },
        { id: "C", label: "C", rows: ["selector-c"] },
      ] }],
      answer: ["A", "B"],
      correctExplanation: "A и B совпадают по обеим меткам. Из совпадения меток нельзя заключить, что приложение готово.",
      answerExplanations: {
        C: "C не совпадает: `app=worker`, хотя требуется `app=shop`.",
      },
      evidence: ["selector-header", "selector-a", "selector-b", "selector-c"],
    },
  },
  attempts: {
    a: {
      type: "pair",
      prompt: "Какое значение вернёт COUNT(*) и сколько разных request_id имели хотя бы одну ошибку?",
      lines: [
        { id: "sql-query", text: "SELECT COUNT(*) FROM attempts WHERE status = 'error';" },
        { id: "sql-columns", text: "request_id | status" },
        { id: "r1-error-a", text: "r1         | error" },
        { id: "r1-error-b", text: "r1         | error" },
        { id: "r2-ok", text: "r2         | ok" },
        { id: "r3-error", text: "r3         | error" },
      ],
      groups: [
        { label: "COUNT(*)", options: [
          { id: "n2", label: "2", rows: ["r1-error-a", "r1-error-b"] },
          { id: "n3", label: "3", rows: ["r1-error-a", "r1-error-b", "r3-error"] },
          { id: "n4", label: "4", rows: ["r1-error-a", "r1-error-b", "r2-ok", "r3-error"] },
        ] },
        { label: "Разных request_id с ошибками", options: [
          { id: "u1", label: "1", rows: ["r1-error-a", "r1-error-b"] },
          { id: "u2", label: "2", rows: ["r1-error-a", "r3-error"] },
          { id: "u3", label: "3", rows: ["r1-error-a", "r1-error-b", "r3-error"] },
        ] },
      ],
      answer: ["n3", "u2"],
      correctExplanation: "COUNT(*) считает три строки со status=error. Среди них два разных request_id: r1 повторяется, а второй — r3. Это не говорит о конечном статусе доставки.",
      answerExplanations: {
        n3: "Три строки со status=error остаются тремя строками для COUNT(*).",
        u2: "Два разных ID — r1 и r3; две строки r1 имеют один request_id.",
        n2: "В таблице три строки со status=error, потому что повтор r1 тоже остаётся отдельной строкой для COUNT(*).",
        n4: "Запрос не считает строку r2 со status=ok: условие пропускает только error.",
        u1: "Есть два разных ID — r1 и r3. Две строки r1 не превращают его в два разных запроса.",
        u3: "Повторная строка r1 имеет тот же request_id. Разных ID только два: r1 и r3.",
      },
      evidence: ["r1-error-a", "r1-error-b", "r3-error"],
    },
    b: {
      type: "pair",
      prompt: "Какое значение вернёт COUNT(*) и сколько разных request_id имели хотя бы одну ошибку?",
      lines: [
        { id: "sql-query", text: "SELECT COUNT(*) FROM attempts WHERE status = 'error';" },
        { id: "sql-columns", text: "request_id | status" },
        { id: "r1-error-a", text: "r1         | error" },
        { id: "r4-error", text: "r4         | error" },
        { id: "r2-ok", text: "r2         | ok" },
        { id: "r3-error", text: "r3         | error" },
      ],
      groups: [
        { label: "COUNT(*)", options: [
          { id: "n2", label: "2", rows: ["r1-error-a", "r4-error"] },
          { id: "n3", label: "3", rows: ["r1-error-a", "r4-error", "r3-error"] },
          { id: "n4", label: "4", rows: ["r1-error-a", "r4-error", "r2-ok", "r3-error"] },
        ] },
        { label: "Разных request_id с ошибками", options: [
          { id: "u1", label: "1", rows: ["r1-error-a"] },
          { id: "u2", label: "2", rows: ["r1-error-a", "r4-error"] },
          { id: "u3", label: "3", rows: ["r1-error-a", "r4-error", "r3-error"] },
        ] },
      ],
      answer: ["n3", "u3"],
      correctExplanation: "Три строки имеют status=error, а их request_id — r1, r4 и r3. Все три ID различаются. Это по-прежнему не определяет конечный статус доставки.",
      answerExplanations: {
        n3: "Три строки со status=error остаются тремя строками для COUNT(*).",
        u3: "r1, r4 и r3 — три разных request_id.",
        n2: "Здесь три строки со status=error: r1, r4 и r3.",
        n4: "r2 со status=ok не проходит условие запроса, поэтому строк ошибок три, не четыре.",
        u1: "r1, r4 и r3 — три разных request_id. В этом варианте повтор r1 заменён на r4.",
        u2: "В варианте B все три строки error имеют разные ID: r1, r4 и r3.",
      },
      evidence: ["r1-error-a", "r4-error", "r3-error"],
    },
  },
};

export function questionFor(id: string, variant: string): WarmupQuestion | null {
  const task = tasks.find((candidate) => candidate.id === id);
  const data = variants[id]?.[variant as "a" | "b"];
  if (!task || !data || (variant !== "a" && variant !== "b")) return null;
  const { answer: _answer, answerExplanations: _answerExplanations, correctExplanation: _correctExplanation, evidence: _evidence, ...visible } = data;
  return structuredClone({ ...task, ...visible, variant });
}

export function gradeWarmup(id: string, variant: string, revision: number, selected: string[]): WarmupGrade | null {
  const task = tasks.find((candidate) => candidate.id === id);
  const data = variants[id]?.[variant as "a" | "b"];
  if (!task || task.revision !== revision || !data || (variant !== "a" && variant !== "b") ||
    !Array.isArray(selected) || selected.some((item) => typeof item !== "string")) return null;

  const answerIds = new Set(data.answer);
  const submitted = new Set(selected);
  if ([...submitted].some((item) => !answerIds.has(item) && !data.groups.some((group) => group.options.some((option) => option.id === item)))) return null;
  const correct = submitted.size === answerIds.size && [...answerIds].every((item) => submitted.has(item));
  if (correct) return { correct: true, expected: [...data.answer], explanation: data.correctExplanation, evidence: [...data.evidence] };

  const wrong = [...submitted].filter((item) => !answerIds.has(item));
  const missing = [...answerIds].filter((item) => !submitted.has(item));
  const explanations = [...wrong, ...missing].map((item) => data.answerExplanations[item]).filter(Boolean);
  const evidence = new Set(data.evidence);
  for (const line of data.lines) if (line.optionId && wrong.includes(line.optionId)) evidence.add(line.id);
  return {
    correct: false, expected: [...data.answer], evidence: [...evidence],
    explanation: [...new Set([...explanations, data.correctExplanation])].join(" "),
  };
}
