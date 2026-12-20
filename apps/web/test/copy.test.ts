// Interface copy that must stay true to the product: counters match the catalogue, no unconfirmed promises, the sign-in form says what it takes.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScenariosView, type ScenarioCard } from "@/components/scenarios-view";
import { AuthForm } from "@/components/auth-form";
import { inactivityNotice } from "@/lib/env";

const count = vi.fn(async (_args: unknown) => 22);
const navigation = vi.hoisted(() => ({ params: null as URLSearchParams | null }));
vi.mock("@wom/db", () => ({ Prisma: { AnyNull: Symbol.for("AnyNull") }, prisma: { scenario: { count: (args: unknown) => count(args) } } }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), useSearchParams: () => navigation.params }));

const landing = async () => {
  const { default: Home } = await import("@/app/page");
  return renderToStaticMarkup(await Home());
};

describe("landing page", () => {
  beforeEach(() => count.mockClear());
  afterEach(() => vi.unstubAllEnvs());

  it("counts a case once: the teaching copies are left out of both counters", async () => {
    await landing();
    expect(count).toHaveBeenCalledTimes(2);
    expect(count.mock.calls[0][0]).toMatchObject({ where: { environmentJson: { not: Symbol.for("AnyNull") } } });
    for (const [args] of count.mock.calls) {
      expect(args).toMatchObject({ where: { isPublished: true, NOT: { tags: { has: "tutorial" } } } });
    }
  });

  it("introduces the trainer and marks the incident in the first heading as an example", async () => {
    const html = await landing();
    const h1 = html.match(/<h1[^>]*>([^]*?)<\/h1>/)?.[1].replace(/<[^>]+>/g, "") ?? "";
    expect(h1).toBe("Nginx отдаёт 502");
    expect(html).toContain("Пример тренировки");
    expect(html).toContain("тренажёр для инженеров и дежурных");
  });

  it("carries no promise the product does not keep", async () => {
    const html = await landing();
    for (const claim of ["Безопасно по умолчанию", "Открытый проект", "open source", "через час", "за неделю", "через минуту"]) {
      expect(html, claim).not.toContain(claim);
    }
  });

  it("the call to action says what happens next and where to read how it works", async () => {
    vi.stubEnv("REGISTRATION_ENABLED", "true");
    const html = await landing();
    expect(html).toContain("Создать аккаунт и начать");
    expect(html).toContain('href="#how"');
    expect(html).toContain('id="how"');
  });

  it("takes guests to login throughout the page on a closed instance", async () => {
    vi.stubEnv("REGISTRATION_ENABLED", "false");
    const html = await landing();
    expect(html).not.toContain('href="/register"');
    expect(html).toMatch(/data-testid="landing-cta"[^>]*href="\/login"|href="\/login"[^>]*data-testid="landing-cta"/);
    expect(html).toContain("Логин и пароль выдаёт администратор");
  });
});

describe("sign-in and sign-up forms", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("shows the configured inactivity period only when auto-disable is enabled", () => {
    vi.stubEnv("INACTIVE_ACCOUNT_DAYS", "0");
    expect(inactivityNotice()).toBe("");
    vi.stubEnv("INACTIVE_ACCOUNT_DAYS", "2");
    expect(inactivityNotice()).toContain("через 2 дня");
  });
  it("the sign-in field is the username (accounts are created without an email)", () => {
    const html = renderToStaticMarkup(createElement(AuthForm, { mode: "login" }));
    expect(html).not.toMatch(/Email или/);
    expect(html).toContain("Имя пользователя");
  });

  it("the sign-up form says there is no email and that the password cannot be recovered by oneself", () => {
    const html = renderToStaticMarkup(createElement(AuthForm, { mode: "register" }));
    expect(html).toContain("Почта не нужна");
    expect(html).toMatch(/Почты нет, пароль сам не восстановить/);
  });
});

const card = (over: Partial<ScenarioCard>): ScenarioCard => ({
  id: "1",
  slug: "nginx-502",
  title: "Nginx отдаёт 502",
  summary: "Сайт не открывается",
  type: "linux",
  difficulty: "JUNIOR",
  durationMin: 20,
  tags: [],
  kind: "container",
  origin: "authored",
  basedOn: [],
  startupSec: null,
  progress: null,
  ...over,
});

describe("catalogue copy", () => {
  const withTutorial = renderToStaticMarkup(
    createElement(ScenariosView, { scenarios: [card({}), card({ id: "2", slug: "nginx-502-tutorial", tags: ["tutorial"] })], capacity: null }),
  );

  it("tells a newcomer where to start when there is a teaching copy", () => {
    expect(withTutorial).toContain("С чего начать");
    expect(withTutorial).toContain("Показать учебные Junior");
  });

  it("does not point to teaching copies that do not exist", () => {
    const html = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [card({}), card({ id: "2", difficulty: "MIDDLE", tags: ["tutorial"] })], capacity: null }));
    expect(html).not.toContain("С чего начать");
  });

  it("offers the origin tabs before the level filter when the catalogue includes both origins and several levels", () => {
    expect(withTutorial).not.toContain("Постмортемы");
    const html = renderToStaticMarkup(
      createElement(ScenariosView, { scenarios: [card({}), card({ id: "2", slug: "key-exhausted", difficulty: "MIDDLE", origin: "postmortem", basedOn: ["Basecamp, 09.11.2018", "GitHub, май 2026"] }), card({ id: "3", slug: "dns-loop", origin: "postmortem" })], capacity: null }),
    );
    expect(html).toMatch(/data-testid="origin-all"[^>]*>.*?Все.*?>3</s);
    expect(html).toMatch(/data-testid="origin-authored"[^>]*>.*?Авторские.*?>1</s);
    expect(html).toMatch(/data-testid="origin-postmortem"[^>]*>.*?Постмортемы.*?>2</s);
    expect(html.indexOf("aria-label=\"Происхождение\"")).toBeGreaterThan(-1);
    expect(html.indexOf("aria-label=\"Происхождение\"")).toBeLessThan(html.indexOf("aria-label=\"Уровень\""));
    // the card says whose incident it is, an authored card says nothing
    expect(html).toContain("Basecamp, 09.11.2018; GitHub, май 2026");
    expect(html.match(/data-testid="based-on"/g)).toHaveLength(2);
    // the link itself is not in the catalogue: it belongs to the finished session
    expect(html).not.toContain("https://");
  });

  it("names the two ways to choose plainly", () => {
    expect(withTutorial).toContain("Выбрать самому");
    expect(withTutorial).toContain("Случайный сценарий");
    expect(withTutorial).not.toContain("Сам решууу");
    expect(withTutorial).not.toContain("(нет)");
  });

  it("keeps both version links and the right progress beside one incident", () => {
    const html = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [card({
      options: [
        { id: "1", slug: "nginx-502", title: "Nginx отдаёт 502", summary: "Сайт не открывается", tags: ["nginx"], format: "regular", durationMin: 20, progress: null, grafana: false },
        { id: "2", slug: "nginx-502-tutorial", title: "Nginx отдаёт 502", summary: "Учебная версия", tags: ["nginx", "tutorial"], format: "tutorial", durationMin: 20, progress: { state: "solved", score: 90 }, grafana: false },
      ],
    })], capacity: null }));
    expect(html.match(/<h3/g)).toHaveLength(1);
    expect(html).toContain('href="/scenarios/nginx-502"');
    expect(html).toContain('href="/scenarios/nginx-502-tutorial"');
    expect(html).toContain("Обычная версия");
    expect(html).toContain("Не пробовал");
    expect(html).toContain('data-testid="progress-solved"');
  });

  it("reports a full Grafana quota on the matching card and offers a live refresh", () => {
    const html = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [card({
      grafana: true,
      options: [{ id: "1", slug: "nginx-502", title: "Nginx отдаёт 502", summary: "Сайт не открывается", tags: ["nginx"], format: "regular", durationMin: 20, progress: null, grafana: true }],
    })], capacity: { all: { active: 2, max: 4 }, kubernetes: { active: 0, max: 3 }, grafana: { active: 2, max: 2 } } }));
    expect(html).toContain("Слоты стенда с Grafana сейчас заняты");
    expect(html).toContain('data-testid="capacity"');
    expect(html).toContain("Обновить");
  });

  it("offers a free Linux stand when the cluster and monitoring slots are full", () => {
    try {
      navigation.params = new URLSearchParams("available=1");
      const scenarios = [
        card({ id: "1", slug: "monitoring", grafana: true }),
        card({ id: "2", slug: "cluster", kind: "kubernetes" }),
        card({ id: "3", slug: "free", kind: "container" }),
      ];
      const html = renderToStaticMarkup(createElement(ScenariosView, { scenarios,
        capacity: { all: { active: 2, max: 4 }, kubernetes: { active: 1, max: 1 }, grafana: { active: 2, max: 2 } } }));
      expect(html).toContain('data-testid="scenario-free"');
      expect(html).not.toContain('data-testid="scenario-cluster"');
      expect(html).not.toContain('data-testid="scenario-monitoring"');
      expect(html).toContain("available%3D1");
    } finally { navigation.params = null; }
  });

  it("routes the card to the eligible or exact-slug version and uses its duration", () => {
    const pair = card({ options: [
      { id: "1", slug: "nginx-502", title: "Nginx отдаёт 502", summary: "Обычная", tags: ["nginx", "regular-only"], format: "regular", durationMin: 20, progress: null, grafana: false },
      { id: "2", slug: "nginx-502-tutorial", title: "Nginx отдаёт 502", summary: "Учебная", tags: ["nginx", "tutorial", "tutorial-only"], format: "tutorial", durationMin: 30, progress: { state: "solved", score: 90 }, grafana: false },
    ] });
    try {
      navigation.params = new URLSearchParams("format=tutorial");
      const byFilter = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [pair], capacity: null }));
      expect(byFilter).toContain('href="/scenarios/nginx-502-tutorial?returnTo=');
      expect(byFilter).toContain(">30 мин<");
      expect(byFilter).toContain('data-testid="progress-solved"');

      navigation.params = new URLSearchParams("q=nginx-502-tutorial");
      const bySlug = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [pair], capacity: null }));
      expect(bySlug).toContain('href="/scenarios/nginx-502-tutorial?returnTo=');

      navigation.params = new URLSearchParams("format=tutorial&q=regular-only");
      const excludedLabel = renderToStaticMarkup(createElement(ScenariosView, { scenarios: [pair], capacity: null }));
      expect(excludedLabel).toContain("Сценариев с такими условиями нет");
    } finally { navigation.params = null; }
  });
});
