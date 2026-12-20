import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ScenarioPage from "@/app/(app)/scenarios/[slug]/page";

const { findScenario, findSession } = vi.hoisted(() => ({ findScenario: vi.fn(), findSession: vi.fn() }));
vi.mock("@wom/db", () => ({
  prisma: {
    scenario: { findUnique: findScenario, findFirst: async () => null },
    trainingSession: {
      findFirst: findSession,
      aggregate: async () => ({ _count: { _all: 0 }, _max: { score: null } }),
    },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "oncall" }) }));
vi.mock("@/lib/capacity", () => ({ getCapacity: async () => null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({}),
}));

async function renderCard(briefMd: string | null, returnTo?: string | string[]) {
  findScenario.mockImplementation(({ select }) => ({
    id: "orders", slug: "orders", title: "Приём заказов", summary: "Проверка каналов",
    type: "Kubernetes", difficulty: "MIDDLE", durationMin: 20, tags: [], isPublished: true,
    environmentJson: { kind: "kubernetes" }, contextJson: {}, sourcesJson: [],
    hintsJson: [{ level: 1, penalty: 5, text: "Текст горячей подсказки" }],
    briefMd: select.briefMd ? briefMd : undefined,
    debriefMd: "Закрытый разбор", solutionScript: "Команда эталонного решения",
  }));
  return renderToStaticMarkup(await ScenarioPage({ params: Promise.resolve({ slug: "orders" }), searchParams: Promise.resolve({ returnTo }) }));
}

describe("pre-session scenario card", () => {
  it("finds the player's latest closed attempt for this scenario without sending the solution", async () => {
    findSession.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: "last-closed", status: "FINISHED", score: 90, createdAt: new Date("2026-12-01T10:00:00Z"), checkAttempts: 2,
    });
    const html = await renderCard(null);
    expect(findSession).toHaveBeenLastCalledWith({
      where: { userId: "oncall", scenarioId: "orders", status: { in: ["FINISHED", "EXPIRED", "KILLED", "FAILED"] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, status: true, createdAt: true, score: true, checkAttempts: true },
    });
    expect(html).toContain('href="/sessions/last-closed"');
    expect(html).toContain("90 из 100");
    expect(html).not.toContain("Закрытый разбор");
  });

  it("returns to validated catalogue results while keeping a separate reset link", async () => {
    const html = await renderCard(null, "/scenarios?q=k8s&format=tutorial&level=JUNIOR&admin=1");
    expect(html).toContain('data-testid="back-to-results"');
    expect(html).toContain('href="/scenarios?q=k8s&amp;level=JUNIOR&amp;format=tutorial"');
    expect(html).toMatch(/<a class="text-muted hover:text-fg" href="\/scenarios">Все сценарии<\/a>/);
    const unsafe = await renderCard(null, "https://evil.example/scenarios?q=private");
    expect(unsafe).not.toContain('data-testid="back-to-results"');
  });

  it("renders only the handout section with its GFM table before starting a session", async () => {
    const html = await renderCard([
      "## Вводная", "Первый закрытый абзац", "",
      "## Памятка дежурного", "Сравни доступность каналов.", "",
      "| Канал | Проверка |", "|---|---|", "| Киоск | Пробный заказ |", "",
      "## После запуска", "Следующий закрытый абзац",
    ].join("\n"));
    expect(html).toContain('data-testid="start-session"');
    const handout = html.match(/<section\b[^>]*\bid="handout"[^>]*>([\s\S]*?)<\/section>/)?.[1];
    expect(handout).toBeDefined();
    expect(handout).toContain("Памятка дежурного");
    expect(handout).toContain("Сравни доступность каналов.");
    expect(handout).toContain('<th scope="col">Канал</th>');
    expect(handout).toContain("<td>Пробный заказ</td>");
    for (const hidden of ["Первый закрытый абзац", "Следующий закрытый абзац", "Текст горячей подсказки", "Закрытый разбор", "Команда эталонного решения"]) {
      expect(html).not.toContain(hidden);
    }
  });

  it.each([null, "## Что известно\n\nСтарый бриф"])("omits the handout on an older card (%s)", async (brief) => {
    const html = await renderCard(brief);
    expect(html).toContain('data-testid="start-session"');
    expect(html).not.toContain('id="handout"');
    expect(html).not.toContain('data-testid="last-attempt"');
    expect(html).not.toContain("Старый бриф");
  });
});
