// End-to-end checks, from the cheap ones that need nothing to the full game flow.
//
// What runs depends on the environment, so the same file serves a dev stack and the production smoke test:
//   - public pages (404, icons, WebSocket 401, phone width) need nothing but E2E_BASE_URL;
//   - the game flow needs an ordinary account (E2E_USER / E2E_PASSWORD);
//   - moderation, killing a session and the disabled-account check need an admin (E2E_ADMIN / E2E_ADMIN_PASSWORD);
//   - one Kubernetes scenario runs only with E2E_KIND=1 (it takes a kind slot).
// On localhost the seeded "demo" account (an admin) is the default for both; production has no such account, so there
// the credentials must come from the environment and the tests without them are skipped.
// E2E_START_LIMIT_SEC (default 30) is the startup budget of the container stand; E2E_ORCHESTRATOR_URL points the
// WebSocket and internal-API checks at the orchestrator directly (default: 127.0.0.1:3080 locally, the public origin otherwise).
//
// An account that is idle for 7 days is disabled by the platform: a production e2e account has to be used at least weekly.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { expect, test, type Browser, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(BASE);
const USER = process.env.E2E_USER ?? (LOCAL ? "demo" : "");
const PASSWORD = process.env.E2E_PASSWORD ?? (LOCAL ? "demo1234" : "");
const ADMIN = process.env.E2E_ADMIN ?? (LOCAL ? "demo" : "");
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? (LOCAL ? "demo1234" : "");
const START_LIMIT_SEC = Number(process.env.E2E_START_LIMIT_SEC ?? 30);
const KIND = process.env.E2E_KIND === "1";
const ORCH = process.env.E2E_ORCHESTRATOR_URL ?? (LOCAL ? "http://127.0.0.1:3080" : BASE);

const ACTIVE_ROW = /идёт|поднимается|в очереди/;

async function openFilters(page: Page) {
  const toggle = page.getByTestId("catalog-filters-toggle");
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function loginAs(page: Page, name: string, password: string) {
  await page.goto("/login");
  await expect(page.locator("form[data-hydrated='true']")).toBeVisible(); // wait for React before submitting
  await page.getByLabel("Имя пользователя").fill(name);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page).toHaveURL(/\/scenarios/);
}

async function newPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE });
  return { context, page: await context.newPage() };
}

async function typeInTerminal(page: Page, text: string) {
  // xterm.js reads keyboard input through a hidden textarea; focus it directly (the canvas host is never "stable" for Playwright)
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type(text, { delay: 5 });
  await page.keyboard.press("Enter");
}

/** stop a leftover active session of the signed-in user (one active stand per user), e.g. from a failed previous run */
async function stopActive(page: Page) {
  await page.goto("/history");
  await expect(page.getByTestId("history-page")).toBeVisible();
  const running = page.locator("tbody tr:visible, [data-testid='history-session']:visible").filter({ hasText: ACTIVE_ROW }).first();
  if (await running.count()) {
    await running.getByRole("link").first().click();
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("stop").click();
    await expect(page.getByTestId("session-status")).toHaveText(/остановлена/);
  }
}

async function register(page: Page, name: string) {
  await page.goto("/register");
  await expect(page.locator("form[data-hydrated='true']")).toBeVisible();
  await page.getByLabel("Имя пользователя").fill(name);
  await page.getByLabel("Пароль").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL(/\/scenarios/);
}

const uniqueName = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

function zipFolder(dir: string, prefix = ""): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d)) {
      const full = path.join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(full).isDirectory()) walk(full, r);
      else files[prefix + r] = new Uint8Array(readFileSync(full));
    }
  };
  walk(dir, "");
  return files;
}

/** a copy of the nginx scenario under a new slug, so it does not collide with the seeded one */
function scenarioZip(slug: string): Buffer {
  const src = path.resolve(__dirname, "../../../scenarios/nginx-502-upstream");
  const files = zipFolder(src, `${slug}/`);
  const yaml = new TextDecoder()
    .decode(files[`${slug}/scenario.yaml`])
    .replace(/slug: nginx-502-upstream/, `slug: ${slug}`)
    .replace(/wom-scenario\/nginx-502-upstream:dev/g, `wom-scenario/${slug}:dev`);
  files[`${slug}/scenario.yaml`] = new TextEncoder().encode(yaml);
  return Buffer.from(zipSync(files));
}

async function upload(page: Page, slug: string) {
  await page.goto("/author");
  const submit = page.getByTestId("submission-submit");
  await expect(submit).toBeHidden();
  const chooser = page.waitForEvent("filechooser");
  await page.getByLabel("Выбрать ZIP-архив").click();
  await (await chooser).setFiles({ name: `${slug}.zip`, mimeType: "application/zip", buffer: scenarioZip(slug) });
  await expect(page.getByTestId("submission-form").getByText(`${slug}.zip`, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Заменить")).toBeVisible();
  await submit.click();
  await expect(page.getByRole("status").filter({ hasText: "формат в порядке" })).toBeVisible();
  await expect(submit).toBeHidden();
  await expect(page.getByTestId(`submission-${slug}`).first().getByTestId("submission-status")).toHaveText("ждёт проверки");
}

async function openSubmission(admin: Page, slug: string) {
  await admin.goto("/admin/submissions");
  await admin.getByTestId(`admin-submission-${slug}`).first().getByTestId("submission-open").click();
  return admin.getByTestId("submission-detail");
}

// ---- what the e2e itself leaves behind, cleaned up in afterAll through the admin pages ----
const createdUsers: string[] = [];
const publishedSlugs: string[] = [];

test.afterAll(async ({ browser }) => {
  if (!ADMIN || (createdUsers.length === 0 && publishedSlugs.length === 0)) return;
  const { context, page } = await newPage(browser);
  try {
    await loginAs(page, ADMIN, ADMIN_PASSWORD);
    // there is no delete for accounts: the test accounts are disabled
    for (const name of createdUsers) {
      await page.goto(`/admin/users?q=${encodeURIComponent(name)}`);
      const disable = page.getByTestId(`user-${name}`).getByTestId("user-disable");
      if (await disable.count()) {
        page.once("dialog", (d) => d.accept());
        await disable.click();
        await expect(page.getByTestId(`user-${name}`)).toContainText("отключён");
      }
    }
    // the published copies leave the catalogue
    for (const slug of publishedSlugs) {
      await page.goto("/admin/scenarios");
      const hide = page.getByTestId(`admin-scenario-${slug}`).getByTestId("scenario-unpublish");
      if (await hide.count()) {
        page.once("dialog", (d) => d.accept());
        await hide.click();
        await expect(page.getByTestId(`admin-scenario-${slug}`)).toContainText("скрыт");
      }
    }
  } finally {
    await context.close();
  }
});

// ---------------------------------------------------------------- public: no account needed

test.describe("public", () => {
  test("a signed-out training link keeps only its pathname through sign-in", async ({ page }) => {
    const path = "/scenarios/nginx-502-upstream";
    await page.goto(`${path}?private=discard`);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
    await expect(page.getByTestId("scenario-detail")).toHaveCount(0);
    const signup = page.getByRole("link", { name: "Зарегистрироваться" });
    if (await signup.count()) {
      await signup.click();
      await expect(page).toHaveURL(`/register?next=${encodeURIComponent(path)}`);
      await page.getByRole("link", { name: "Войти", exact: true }).click();
      await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
    }
    if (USER && PASSWORD) {
      await expect(page.locator("form[data-hydrated='true']")).toBeVisible();
      await page.getByLabel("Имя пользователя").fill(USER);
      await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Войти" }).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByTestId("scenario-detail")).toBeVisible();
    }
  });

  test("an unknown page gets a Russian 404 with a way back", async ({ page }) => {
    const res = await page.goto("/no-such-page");
    expect(res?.status()).toBe(404);
    await expect(page.getByTestId("not-found")).toContainText("Такой страницы нет");
    await expect(page.getByRole("link", { name: "К сценариям" })).toBeVisible();
  });

  test("the icon and the link preview image are served", async ({ request }) => {
    const icon = await request.get("/icon.svg");
    expect(icon.status()).toBe(200);
    const og = await request.get("/opengraph-image");
    expect(og.status()).toBe(200);
    expect(og.headers()["content-type"]).toContain("image/png");
  });

  test("terminal WebSocket rejects a bad token", async ({ request }) => {
    // on production this goes through Caddy (/ws/term/* -> orchestrator), the same way the browser connects
    const res = await request.get(`${ORCH}/ws/term/anything?token=wrong`, {
      headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(401);
  });

  test("internal API is closed without the shared secret", async ({ request }) => {
    test.skip(!process.env.E2E_ORCHESTRATOR_URL && !LOCAL, "the orchestrator is not published on this host");
    const res = await request.post(`${ORCH}/sessions`, { data: { userId: "x", scenarioId: "y" } });
    expect(res.status()).toBe(401);
  });

  test("the public pages fit a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const url of ["/", "/login", "/register", "/changelog"]) {
      await page.goto(url);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal scroll on ${url}`).toBeLessThanOrEqual(0);
    }
  });

  test("the public release demo keeps the active terminal and links to each edition", async ({ page }) => {
    await page.goto("/changelog");
    const preview = page.getByRole("figure", { name: "Пример рабочей области" });
    await preview.getByRole("button", { name: "Терминал 2" }).click();
    await preview.getByRole("button", { name: "На всю ширину" }).click();
    await expect(preview.locator("#preview-workspace")).toHaveAttribute("data-wide", "true");
    await preview.getByRole("button", { name: "Вернуть бриф к результату проверки" }).click();
    await expect(preview.locator("#preview-workspace")).toHaveAttribute("data-wide", "false");
    await expect(preview).toContainText("tail -f");
    await page.getByRole("link", { name: "9 декабря", exact: true }).click();
    await expect(page).toHaveURL(/#2026-12-09$/);
  });

  test("anyone can register with a login and a password only", async ({ page }) => {
    const name = uniqueName("e2e");
    createdUsers.push(name);
    await register(page, name);
    await expect(page.getByText(name)).toBeVisible();
  });
});

// ---------------------------------------------------------------- an ordinary player

test.describe("player", () => {
  test.skip(!USER, "set E2E_USER and E2E_PASSWORD");

  // one sign-in for the whole group: the login endpoint allows ten attempts a minute per address
  let cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
  test.beforeAll(async ({ browser }) => {
    const { context, page } = await newPage(browser);
    try {
      await loginAs(page, USER, PASSWORD);
      cookies = await context.cookies();
    } finally {
      await context.close();
    }
  });
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies(cookies);
    await stopActive(page);
  });
  test.afterEach(async ({ page }) => {
    await stopActive(page);
  });

  test("engineer fixes nginx-502 end to end", async ({ page }) => {
    await page.goto("/scenarios");
    const card = page.getByTestId("scenario-nginx-502-upstream");
    await expect(card).toBeVisible();
    const t0 = Date.now();
    await card.getByTestId("scenario-details").click();
    await expect(page.getByTestId("scenario-detail")).toBeVisible();
    await page.getByTestId("start-session").click();

    await expect(page).toHaveURL(/\/sessions\//);
    await expect(page.getByTestId("session-status")).toHaveText("идёт", { timeout: 60_000 });
    const startupSeconds = (Date.now() - t0) / 1000;
    console.log(`session RUNNING after ${startupSeconds.toFixed(1)} s (incl. page navigation)`);
    expect(startupSeconds).toBeLessThan(START_LIMIT_SEC);

    // terminal connects and shows a shell prompt for the on-call user
    await expect(page.getByTestId("terminal-status")).toHaveText("подключён");
    await test.step("the player can resize the brief and terminal with the mouse and keyboard", async () => {
      const divider = page.getByRole("separator", { name: "Ширина брифа" });
      const briefWidth = () => page.locator("#brief").evaluate((el) => el.clientWidth);
      const terminalWidth = () => page.getByTestId("terminal").evaluate((el) => el.clientWidth);
      await divider.press("Home");
      const narrowBrief = await briefWidth();
      const wideTerminal = await terminalWidth();
      const box = (await divider.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 80, y, { steps: 4 });
      await page.mouse.up();
      await expect.poll(briefWidth).toBeGreaterThan(narrowBrief + 32);
      await expect.poll(terminalWidth).toBeLessThan(wideTerminal - 32);
      await divider.press("Home");
      await expect.poll(terminalWidth).toBe(wideTerminal);
    });
    await typeInTerminal(page, "whoami");
    await expect(page.getByTestId("terminal")).toContainText("oncall");

    // the keyboard is not trapped: a double Escape leaves the terminal for the Check button (WCAG 2.1.2)
    await page.locator(".xterm-helper-textarea").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("check")).toBeFocused();
    await page.waitForTimeout(600); // readline drops a lone Escape after 500 ms; typing sooner would make it a Meta key

    // hardened sandbox: /usr/bin is read-only even for root
    await typeInTerminal(page, "sudo touch /usr/bin/evil");
    await expect(page.getByTestId("terminal")).toContainText("Read-only file system");

    await test.step("checking and reading the criteria leave the terminal at full height", async () => {
      const terminalHeight = () => page.getByTestId("terminal").evaluate((el) => el.clientHeight);
      const height = await terminalHeight();
      await page.getByTestId("check").click();
      const result = page.getByTestId("check-result");
      const summary = result.locator("summary");
      await expect(summary).toContainText("Не решено");
      await expect(result.getByRole("list")).toBeHidden();
      expect(await terminalHeight()).toBe(height);
      await summary.press("Enter");
      await expect(result.getByRole("list")).toBeVisible();
      await expect(result.getByRole("list")).toContainText("502");
      expect(await terminalHeight()).toBe(height);
      await summary.getByText("Скрыть").click();
      await expect(result.getByRole("list")).toBeHidden();
      await page.getByTestId("check").click();
      await expect(page.getByTestId("check-announce")).toContainText("Проверка 2.");
      await expect(result.getByRole("list")).toBeHidden();
      expect(await terminalHeight()).toBe(height);
      if (await page.getByTestId("wide-terminal").isVisible()) {
        const width = await page.getByTestId("terminal").evaluate((el) => el.clientWidth);
        await page.getByTestId("wide-terminal").click();
        await expect(page.getByRole("separator", { name: "Ширина брифа" })).toBeHidden();
        expect(await page.getByTestId("terminal").evaluate((el) => el.clientWidth)).toBeGreaterThan(width);
        await page.getByTestId("wide-result").click();
        await expect(summary).toBeFocused();
        await expect(page.getByTestId("terminal")).toContainText("oncall");
        expect(await terminalHeight()).toBe(height);
      }
    });

    // hint level 1 is free
    await page.getByTestId("hint-1").click();
    await expect(page.getByText(/Направление:/)).toBeVisible();

    // fix like a real engineer would
    await typeInTerminal(page, "sudo sed -i 's/127.0.0.1:8082/127.0.0.1:8081/' /etc/nginx/sites-available/default && sudo service nginx reload");
    await expect(page.getByTestId("terminal")).toContainText("Reloading nginx");

    await page.getByTestId("check").click();
    await expect(page.getByTestId("check-result")).toContainText("Решено");
    await expect(page.getByTestId("session-status")).toHaveText("решено");
    await expect(page.getByTestId("check-result")).toContainText("Баллы: 100");
    await expect(page.getByTestId("check-result").getByRole("list")).toBeVisible();

    // debrief appears only after the session is over
    await expect(page.getByTestId("debrief")).toContainText("Что было сломано", { timeout: 20_000 });
    // the hint opened before the end is still readable after a reload of the finished session
    await page.reload();
    await expect(page.getByText(/Направление:/)).toBeVisible();
    await page.screenshot({ path: "test-results/solved.png", fullPage: true }); // evidence; the html reporter wipes e2e-report/

    // history has the row, and the catalogue remembers the solved scenario
    await page.goto("/history");
    await page.getByTestId("history-search").fill("Nginx");
    await page.getByTestId("history-outcome").selectOption("solved");
    await page.getByTestId("history-filter").click();
    await expect(page).toHaveURL(/outcome=solved/);
    const row = page.locator("tbody tr:visible, [data-testid='history-session']:visible").filter({ hasText: "Nginx отдаёт 502" }).first();
    await expect(row).toContainText("решено");
    await row.getByTestId("history-retry").click();
    await expect(page.getByTestId("last-attempt")).toContainText("решено");
    await page.goto("/scenarios");
    await expect(page.getByTestId("scenario-nginx-502-upstream").getByTestId("progress-solved")).toContainText("решено");
    await expect(page.getByTestId("solved-count")).toContainText("решено");
  });

  test("terminal tabs keep their own shell and receive output while hidden", async ({ page }) => {
    const shells: WebSocketRoute[] = [];
    const closed: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/ws\/term\//, (socket) => {
      shells.push(socket);
      socket.onClose(() => closed.push(socket));
      socket.onMessage((message) => {
        const frame = JSON.parse(message.toString());
        if (frame.type === "input") socket.send(Buffer.from(`input=${frame.data}\r\n`));
        if (frame.type === "ping") socket.send(JSON.stringify({ type: "pong" }));
      });
    });

    await page.goto("/scenarios/nginx-502-upstream");
    await page.getByTestId("start-session").click();
    const tabs = page.getByRole("tablist", { name: "Терминалы" });
    const tab = (id: number) => tabs.getByRole("tab", { name: `Терминал ${id}`, exact: true });
    const panel = page.getByRole("tabpanel");
    const add = page.getByRole("button", { name: "Открыть терминал" });
    const connected = () => expect(panel.getByTestId("terminal-status")).toHaveText("подключён");
    await connected();
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await panel.locator(".xterm-helper-textarea").press("x");
    await expect(panel).toContainText("input=x");
    await add.click();
    await connected();
    await expect(tab(2)).toHaveAttribute("aria-selected", "true");
    await panel.locator(".xterm-helper-textarea").press("y");
    await expect(panel).toContainText("input=y");
    await expect(panel).not.toContainText("input=x");
    await panel.getByTestId("terminal-sr").click();
    await expect(panel.getByTestId("terminal-sr")).toHaveAttribute("aria-pressed", "true");
    shells[0].send(Buffer.from("background log\r\n"));

    await add.click();
    await connected();
    await expect(add).toBeDisabled();
    await tab(3).press("Home");
    await expect(tab(1)).toBeFocused();
    await expect(panel.getByTestId("terminal-sr")).toHaveAttribute("aria-pressed", "true");
    await expect(panel).toContainText("background log");
    await expect(panel).toContainText("input=x");
    await expect(panel).not.toContainText("input=y");
    await tab(1).press("ArrowRight");
    await expect(tab(2)).toBeFocused();
    await expect(panel).toContainText("input=y");
    expect(shells).toHaveLength(3);
    expect(closed).toHaveLength(0);

    await page.setViewportSize({ width: 375, height: 812 });
    const close = page.getByRole("button", { name: "Закрыть терминал 2" });
    await tabs.scrollIntoViewIfNeeded();
    for (const control of [tab(1), tab(2), tab(3), add, close]) await expect(control).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await close.click();
    await expect(tab(2)).toHaveCount(0);
    await expect(add).toBeEnabled();
    await expect.poll(() => closed.length).toBe(1);
    expect(closed[0]).toBe(shells[1]);
    await tab(1).click();
    await expect(panel).toContainText("background log");
    await expect(panel.locator(".xterm-helper-textarea")).toBeFocused();
  });

  test("a second stand is refused while one is running", async ({ page }) => {
    // the start button of a second scenario rendered before the first session exists
    const other = await page.context().newPage();
    await other.goto("/scenarios/disk-full");
    await expect(other.getByTestId("start-session")).toBeVisible();

    await page.goto("/scenarios/nginx-502-upstream");
    await page.getByTestId("start-session").click();
    await expect(page).toHaveURL(/\/sessions\//);

    await other.getByTestId("start-session").click();
    await expect(other.getByText("У тебя уже идёт сессия")).toBeVisible();
    await other.close();
  });

  test("giving up opens the debrief and offers the way back", async ({ page }) => {
    await page.goto("/scenarios/nginx-502-upstream");
    await page.getByTestId("start-session").click();
    await expect(page).toHaveURL(/\/sessions\//);
    const sessionUrl = page.url();
    await page.goto("/scenarios");
    const phone = { width: 375, height: 812 };
    await page.setViewportSize(phone);
    await page.getByRole("link", { name: "Продолжить сессию" }).click();
    await expect(page).toHaveURL(sessionUrl);
    await expect(page.getByTestId("session-status")).toHaveText("идёт", { timeout: 60_000 });
    await expect(page.getByTestId("terminal-status")).toHaveText("подключён");
    const terminalHeight = () => page.getByTestId("terminal").evaluate((el) => el.clientHeight);
    const height = await terminalHeight();
    expect(height).toBeLessThanOrEqual(phone.height);
    await page.setViewportSize({ ...phone, width: 414 });
    await page.setViewportSize(phone);
    await expect.poll(terminalHeight).toBe(height);
    // The focused terminal covers the page controls on narrow screens.
    const workspace = page.locator("[data-terminal-workspace]");
    await workspace.locator("details > summary").filter({ hasText: /^Ещё$/ }).click();
    await workspace.getByRole("button", { name: "К заданию и подсказкам" }).click();
    const embeddedHeight = await terminalHeight();
    await page.getByRole("link", { name: "Бриф ↓" }).click();
    await expect(page.locator("#brief summary").first()).toBeInViewport();
    expect(await terminalHeight()).toBe(embeddedHeight);
    await expect(page.getByTestId("stop")).toHaveText("Сдаться и открыть разбор");
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("stop").click();
    await expect(page.getByTestId("session-status")).toHaveText("остановлена");
    await expect(page.getByTestId("debrief")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("check")).toHaveCount(0);
    await expect(page.getByTestId("restart")).toHaveAttribute("href", "/scenarios/nginx-502-upstream");
  });

  test("the catalogue has a heading, named filter groups and cards in lists", async ({ page }) => {
    await page.goto("/scenarios");
    await openFilters(page);
    await expect(page.getByRole("heading", { level: 1, name: "Сценарии" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Уровень" })).toBeVisible();
    await expect(page.getByRole("list").first().getByRole("listitem").first()).toBeVisible();
    // a filter shows its state by more than colour: the pressed chip gets a tick
    const chip = page.getByTestId("filter-tutorial");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(chip).toContainText("✓");
  });

  test("search combines a title, tag and other filters and can recover from an empty result", async ({ page }) => {
    await page.goto("/scenarios");
    const search = page.getByRole("searchbox", { name: "Поиск сценария" });
    const nginx = page.getByTestId("scenario-nginx-502-upstream");
    await search.pressSequentially("nginx");
    await expect(search).toHaveValue("nginx");
    await expect(page).toHaveURL(/q=nginx/);
    await search.fill("ОТДАЕТ  #nginx");
    await expect(nginx).toBeVisible();
    await expect(page.getByTestId("scenario-disk-full")).toHaveCount(0);
    await nginx.getByTestId("scenario-details").click();
    await expect(page).toHaveURL(/\/scenarios\/nginx-502-upstream\?returnTo=/);
    await page.getByTestId("back-to-results").click();
    await expect(search).toHaveValue("ОТДАЕТ  #nginx");
    await page.reload();
    await expect(search).toHaveValue("ОТДАЕТ  #nginx");
    await openFilters(page);
    await page.getByRole("button", { name: "Kubernetes", exact: true }).click();
    await expect(nginx).toHaveCount(0);
    await search.fill("заведомонетсовпадений");
    await expect(page.getByText(/Сценариев с такими условиями нет/)).toBeVisible();
    await page.getByRole("button", { name: "Сбросить фильтры" }).click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(nginx).toBeVisible();
    await expect(page.getByTestId("scenario-disk-full")).toBeVisible();
  });

  test("the catalogue splits into authored and postmortem scenarios", async ({ page }) => {
    await page.goto("/scenarios");
    const tab = page.getByTestId("origin-postmortem");
    test.skip((await tab.count()) === 0, "this catalogue has no postmortem scenario");
    await openFilters(page);
    await expect(page.getByRole("group", { name: "Происхождение" })).toBeVisible();
    await expect(page.getByTestId("origin-all")).toHaveAttribute("aria-pressed", "true");
    // the seeded nginx case is authored: it leaves the list on the postmortem tab and comes back on the authored one
    await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("origin-note")).toContainText("реальных инцидентов");
    await expect(page.getByTestId("scenario-nginx-502-upstream")).toHaveCount(0);
    await page.getByTestId("origin-authored").click();
    await expect(page.getByTestId("scenario-nginx-502-upstream")).toBeVisible();
    // the origin row comes before the level filter
    const order = await page.evaluate(() => {
      const a = document.querySelector("[aria-label=\"Происхождение\"]");
      const b = document.querySelector("[aria-label=\"Уровень\"]");
      return a && b ? Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
    });
    expect(order).toBe(true);
  });

  test("the wheel picks a scenario from the filtered pool", async ({ page }) => {
    await page.goto("/scenarios");
    await page.getByTestId("tab-random").click();
    await page.getByTestId("spin").click();
    await expect(page.getByTestId("wheel-result")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("wheel-result").getByTestId("scenario-details")).toBeVisible();
  });

  test("the app pages fit a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const url of ["/scenarios", "/history", "/author", "/scenarios/nginx-502-upstream"]) {
      await page.goto(url);
      await expect(page.locator("main h1")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal scroll on ${url}`).toBeLessThanOrEqual(0);
    }
  });

  test("a Kubernetes teaching case opens its help stage by stage", async ({ page }) => {
    test.skip(!KIND, "set E2E_KIND=1: the test takes a kind slot");
    await page.goto("/scenarios/broken-probes-tutorial");
    await page.getByTestId("start-session").click();
    await expect(page).toHaveURL(/\/sessions\//);
    // the help panel is there while the cluster is still coming up
    await expect(page.getByTestId("guide")).toContainText("0 / ");
    await page.getByTestId("guide-next").click();
    await expect(page.getByTestId("guide-stage-1")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("guide-stage-1")).toBeVisible(); // remembered in the browser
    // the stand is cancelled by afterEach
  });
});

// ---------------------------------------------------------------- moderation and administration

test.describe("admin", () => {
  test.skip(!ADMIN || !USER, "set E2E_USER and E2E_ADMIN with their passwords");

  test("author cabinet: upload a scenario zip, moderator tests and publishes it", async ({ browser }) => {
    test.setTimeout(240_000);
    const slug = "e2e-nginx-copy";
    publishedSlugs.push(slug);
    const author = await newPage(browser);
    const admin = await newPage(browser);
    try {
      await loginAs(author.page, USER, PASSWORD);
      await author.page.goto("/author");
      await expect(author.page.getByTestId("author-skill-link")).toHaveAttribute("href", "/api/author/skill");
      await upload(author.page, slug);

      // moderator: test and publish live on the submission page, next to its files
      await loginAs(admin.page, ADMIN, ADMIN_PASSWORD);
      const detail = await openSubmission(admin.page, slug);
      await expect(detail.getByTestId("submission-files")).toContainText("image/Dockerfile");
      await expect(detail.getByTestId("submission-files")).toContainText(`slug: ${slug}`);
      await expect(detail.getByTestId("submission-archive")).toHaveAttribute("href", /\/api\/admin\/submissions\/[^/]+\/archive$/);
      await detail.getByTestId("submission-test").click();
      await expect(detail.getByTestId("admin-submission-status")).toHaveText("проверка пройдена", { timeout: 180_000 });
      await detail.getByTestId("submission-approve").click();
      await expect(detail.getByTestId("admin-submission-status")).toHaveText("опубликован");

      await author.page.goto("/scenarios");
      await expect(author.page.getByTestId(`scenario-${slug}`)).toBeVisible();
    } finally {
      await author.context.close();
      await admin.context.close();
    }
  });

  test("a rejected submission shows the moderator's note to the author", async ({ browser }) => {
    const slug = "e2e-reject-copy";
    const note = "e2e: отклонено автоматическим тестом";
    const author = await newPage(browser);
    const admin = await newPage(browser);
    try {
      await loginAs(author.page, USER, PASSWORD);
      await upload(author.page, slug);

      await loginAs(admin.page, ADMIN, ADMIN_PASSWORD);
      const detail = await openSubmission(admin.page, slug);
      await detail.getByPlaceholder("комментарий автору").fill(note);
      await detail.getByTestId("submission-reject").click();
      await expect(detail.getByTestId("admin-submission-status")).toHaveText("отклонён");

      await author.page.goto("/author");
      const card = author.page.getByTestId(`submission-${slug}`).first();
      await expect(card.getByTestId("submission-status")).toHaveText("отклонён");
      await expect(card).toContainText(note);
    } finally {
      await author.context.close();
      await admin.context.close();
    }
  });

  test("an administrator can stop a player's session", async ({ browser }) => {
    const player = await newPage(browser);
    const admin = await newPage(browser);
    try {
      await loginAs(player.page, USER, PASSWORD);
      await stopActive(player.page);
      await player.page.goto("/scenarios/nginx-502-upstream");
      await player.page.getByTestId("start-session").click();
      await expect(player.page.getByTestId("session-status")).toHaveText("идёт", { timeout: 60_000 });

      await loginAs(admin.page, ADMIN, ADMIN_PASSWORD);
      await admin.page.goto("/admin/sessions");
      const row = admin.page.getByRole("row").filter({ hasText: USER }).filter({ hasText: ACTIVE_ROW }).first();
      admin.page.once("dialog", (d) => d.accept());
      await row.getByTestId("session-kill").click();

      // the player's page notices at the next poll (10 s while running)
      await expect(player.page.getByTestId("session-status")).toHaveText("остановлена", { timeout: 30_000 });
    } finally {
      await player.context.close();
      await admin.context.close();
    }
  });

  test("a disabled account cannot sign in", async ({ browser }) => {
    const name = uniqueName("e2e-off");
    createdUsers.push(name);
    const fresh = await newPage(browser);
    const admin = await newPage(browser);
    try {
      await register(fresh.page, name);

      await loginAs(admin.page, ADMIN, ADMIN_PASSWORD);
      await admin.page.goto(`/admin/users?q=${encodeURIComponent(name)}`);
      admin.page.once("dialog", (d) => d.accept());
      await admin.page.getByTestId(`user-${name}`).getByTestId("user-disable").click();
      await expect(admin.page.getByTestId(`user-${name}`)).toContainText("отключён");

      const again = await newPage(browser);
      try {
        await again.page.goto("/login");
        await expect(again.page.locator("form[data-hydrated='true']")).toBeVisible();
        await again.page.getByLabel("Имя пользователя").fill(name);
        await again.page.getByLabel("Пароль").fill("correct-horse-battery");
        await again.page.getByRole("button", { name: "Войти" }).click();
        await expect(again.page.getByRole("alert").filter({ hasText: "отключена" })).toBeVisible();
        await expect(again.page).toHaveURL(/\/login/);
      } finally {
        await again.context.close();
      }
    } finally {
      await fresh.context.close();
      await admin.context.close();
    }
  });
});
