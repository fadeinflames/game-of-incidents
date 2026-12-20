import { expect, test } from "@playwright/test";

async function centerTap(locator: import("@playwright/test").Locator) {
  await locator.evaluate((element) => element.scrollIntoView({ block: "nearest", inline: "center" }));
  await locator.click({ timeout: 5000 });
}

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201";
const isolated = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(base);
let createdSession: string | undefined;
test.afterEach(async ({ page }) => {
  if (!createdSession || !isolated) return;
  await page.request.delete(`/api/sessions/${createdSession}`, { headers: { Origin: new URL(base).origin } });
  createdSession = undefined;
});

test("mobile terminal keeps its PTY across tabs, exposes keyboard controls and refits to viewport", async ({ page }, testInfo) => {
  test.skip(!isolated, "modifies a local test session only");
  let hasOutput = false;
  page.on("websocket", socket => {
    if (socket.url().includes("/ws/term/")) {
      socket.on("framereceived", frame => { if (typeof frame.payload !== "string") hasOutput = true; });
    }
  });
  const sentFrames: string[] = [];
  page.on("websocket", (socket) => socket.on("framesent", (frame) => {
    if (typeof frame.payload === "string") sentFrames.push(frame.payload);
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  const username = `tm-${testInfo.project.name.slice(0, 3)}-${Date.now().toString(36)}`;
  const register = await page.request.post("/api/auth/register", { data: { username, password: `Local-${crypto.randomUUID()}` } });
  expect(register.ok(), await register.text()).toBe(true);
  await page.goto("/scenarios?q=502");
  await expect(page.getByTestId("scenario-nginx-502-upstream")).toBeVisible();
  await page.goto("/scenarios/nginx-502-upstream", { waitUntil: "networkidle" });
  let startRequests = 0;
  await page.route("**/api/sessions", async route => {
    if (route.request().method() !== "POST") return route.continue();
    startRequests++;
    // Drop the reply only after the actual server accepted the request.
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.ok()).toBe(true);
    await route.abort("connectionreset");
  });
  await page.getByTestId("start-session").click({ timeout: 12_000 });
  await expect(page).toHaveURL(/\/sessions\//);
  expect(startRequests).toBe(1);
  createdSession = new URL(page.url()).pathname.split("/").at(-1);
  await expect(page.getByTestId("terminal-status")).toHaveText("подключён", { timeout: 45_000 });
  await expect(page.getByTestId("terminal-keyboard-bar")).toBeVisible();
  await page.getByRole("button", { name: "Ряд символов" }).click();
  await centerTap(page.getByTestId("terminal-key-settings"));
  await expect(page.getByRole("checkbox", { name: "=" })).toBeVisible();
  await page.getByRole("checkbox", { name: "=" }).check();
  await expect(page.getByRole("button", { name: "=", exact: true })).toBeVisible();
  await centerTap(page.getByTestId("terminal-key-settings"));
  await page.locator("[data-terminal-workspace] summary").click({ timeout: 5000 });
  await centerTap(page.getByTestId("terminal-work-mode"));
  await expect(page.locator("[data-terminal-workspace]")).toHaveAttribute("data-terminal-work-mode", "true");
  await centerTap(page.getByTestId("terminal-work-mode"));
  await expect(page.locator("[data-terminal-workspace]")).not.toHaveAttribute("data-terminal-work-mode", "true");
  await page.locator("[data-terminal-workspace] summary").click();
  await page.screenshot({ path: "../../.cache/goi-mobile/screens/terminal-mobile-initial.png", fullPage: true });

  await expect.poll(() => hasOutput, { timeout: 15_000 }).toBe(true);
  const shell = page.locator(".xterm-helper-textarea").first();
  await shell.focus();
  await expect(shell).toBeFocused();
  await page.keyboard.type("echo term-search-needle");
  await page.keyboard.press("Enter");
  await centerTap(page.getByTestId("terminal-search-toggle"));
  await page.getByRole("textbox", { name: "Поиск в выводе терминала" }).fill("term-search-needle");
  // The prompt and command echo can arrive before stdout. Search again as
  // output arrives without ever sending the command a second time.
  await expect(async () => {
    await page.getByRole("button", { name: "Следующее совпадение" }).click();
    await expect(page.getByText(/^[12] из [12]$/)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 12_000 });
  await page.locator("[data-terminal-workspace] summary").click();
  await centerTap(page.getByTestId("terminal-observations-toggle"));
  const notes = page.getByRole("region", { name: "Наблюдения из терминала" });
  await notes.getByText("Закрепить выделение").click();
  await expect(notes.locator("pre")).toHaveText("term-search-needle");
  await notes.getByRole("textbox").fill("Сверить последние строки");
  await notes.getByRole("button", { name: "Удалить фрагмент TTY 1" }).click();
  await notes.getByRole("button", { name: "Закрыть" }).click();
  await page.getByTestId("terminal-search-toggle").click();
  await shell.focus();
  await centerTap(page.getByRole("button", { name: "Ctrl", exact: true }));
  await page.keyboard.type("c");
  await expect.poll(() => sentFrames.some((frame) => {
    try { return JSON.parse(frame).data === "\u0003"; } catch { return false; }
  })).toBe(true);

  const inputs = () => sentFrames.flatMap((frame) => {
    try { const parsed = JSON.parse(frame); return parsed.type === "input" ? [parsed.data as string] : []; } catch { return []; }
  });
  const clipboard = await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "printf safe");
    return document.querySelector(".xterm-helper-textarea")?.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  });
  expect(clipboard).toBe(false);
  await expect.poll(() => inputs().some((data) => data === "printf safe" || data === "\x1b[200~printf safe\x1b[201~")).toBe(true);
  await page.keyboard.press("Control+c");
  const beforeConfirmedPaste = inputs().length;
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "first\nsecond");
    document.querySelector(".xterm-helper-textarea")?.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await expect(page.getByTestId("terminal-editor")).toBeVisible();
  await expect(page.getByLabel("Текст команды")).toHaveValue("first\nsecond");
  await expect.poll(() => inputs().length).toBe(beforeConfirmedPaste);
  await centerTap(page.getByTestId("terminal-editor-submit"));
  await expect.poll(() => inputs().slice(beforeConfirmedPaste).join("")).toContain("first\rsecond");
  await expect(page.getByTestId("terminal-editor")).toBeHidden();
  await centerTap(page.getByTestId("terminal-editor-open"));
  await page.getByLabel("Текст команды").fill("printf 'одна\\nдве'\nprintf done\n");
  await centerTap(page.getByTestId("terminal-editor-submit"));
  await expect(page.getByRole("alert").filter({ hasText: "управляющий символ" })).toBeVisible();
  await centerTap(page.getByTestId("terminal-editor-submit"));
  await expect(page.getByTestId("terminal-editor")).toBeHidden();
  await expect.poll(() => inputs().some((data) => data.includes("одна"))).toBe(true);

  await page.getByRole("tab", { name: "Терминал 1" }).click();
  await page.getByRole("button", { name: "Открыть терминал" }).click();
  await expect(page.getByRole("tab", { name: "Терминал 2" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[role="tabpanel"]:visible').getByTestId("terminal-status")).toHaveText("подключён", { timeout: 15_000 });
  await page.locator("[data-terminal-workspace] summary").click({ timeout: 5000 });
  await centerTap(page.getByTestId("terminal-observations-toggle"));
  await expect(page.getByText(/0\s*\/\s*3/).first()).toBeVisible();
  await page.getByRole("region", { name: "Наблюдения из терминала" }).getByRole("button", { name: "Закрыть" }).click();
  await centerTap(page.getByTestId("terminal-editor-open"));
  await page.getByRole("textbox", { name: "Текст команды" }).fill("printf tab-one");
  await page.getByRole("button", { name: "Отменить правку" }).click();
  await expect(page.getByRole("textbox", { name: "Текст команды" })).toHaveValue("");
  await page.getByRole("textbox", { name: "Текст команды" }).fill("printf tab-one");
  await page.getByRole("button", { name: "← Слово" }).click();
  await expect(page.getByRole("textbox", { name: "Текст команды" })).toHaveJSProperty("selectionStart", 7);
  await page.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("tab", { name: "Терминал 1" }).click();
  await centerTap(page.getByTestId("terminal-editor-open"));
  await expect(page.getByRole("textbox", { name: "Текст команды" })).toHaveValue("printf 'одна\\nдве'\nprintf done\n");
  await page.getByRole("textbox", { name: "Текст команды" }).fill("printf tab-two");
  await page.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("tab", { name: "Терминал 2" }).click();
  await centerTap(page.getByTestId("terminal-editor-open"));
  await expect(page.getByRole("textbox", { name: "Текст команды" })).toHaveValue("printf tab-one");
  await page.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("tab", { name: "Терминал 1" }).click();
  await page.getByRole("tab", { name: "Терминал 1" }).click();
  await expect(page.getByRole("tab", { name: "Терминал 1" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[role="tabpanel"]:visible').getByTestId("terminal-status")).toHaveText("подключён");
  await page.getByRole("button", { name: "Открыть терминал" }).click();
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Открыть терминал" })).toBeDisabled();
  await page.screenshot({ path: "../../.cache/goi-mobile/screens/terminal-mobile-tabs.png", fullPage: true });

  const before = await page.locator(".xterm-screen:visible").last().boundingBox();
  await page.locator('[role="tabpanel"]:visible .xterm-helper-textarea').focus();
  for (let i = 0; i < 5; i++) {
    await page.setViewportSize({ width: 390, height: 430 });
    await expect.poll(async () => {
      const grid = await page.locator('[role="tabpanel"]:visible .xterm-screen').boundingBox();
      const controls = await page.getByTestId("terminal-keyboard-bar").boundingBox();
      return { hasRows: !!grid && grid.height > 0,
        overlap: grid && controls ? Math.max(0, Math.round(grid.y + grid.height - controls.y - 1)) : null,
        overflow: controls ? Math.max(0, Math.round(controls.y + controls.height - 431)) : null };
    }).toEqual({ hasRows: true, overlap: 0, overflow: 0 });
    if (i < 4) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(async () => (await page.locator('[role="tabpanel"]:visible .xterm-screen').boundingBox())?.height ?? 0).toBeGreaterThan(300);
    }
  }
  const after = await page.locator(".xterm-screen:visible").last().boundingBox();
  expect(before && after && after.height).toBeTruthy();
  expect(after!.height).toBeLessThan(before!.height);
  await page.screenshot({ path: "../../.cache/goi-mobile/screens/terminal-mobile-390x430.png", fullPage: false });
  await centerTap(page.getByRole("button", { name: "Увеличить шрифт" }));
  await expect(page.locator(".xterm-screen:visible").last()).toBeVisible();
  await centerTap(page.getByRole("button", { name: "Скрыть клавиатуру" }));
  await expect(page.locator('[data-terminal-workspace]')).not.toHaveClass(/fixed/);
  await page.setViewportSize({ width: 1365, height: 900 });
  const separator = page.getByRole("separator", { name: "Ширина брифа" });
  await expect(separator).toBeVisible();
  await separator.press("ArrowRight");
  await expect(separator).toHaveAttribute("aria-valuenow", "40");
  await expect(page.getByRole("tab")).toHaveCount(3);
  await separator.press("0");
  await expect(separator).toHaveAttribute("aria-valuenow", "38");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow")));
  await expect(page.getByTestId("session-status")).toBeVisible();

  await page.getByTestId("check").click();
  await page.locator('[role="tabpanel"]:visible .xterm-helper-textarea').focus();
  await expect(page.getByTestId("check-result")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[role="tabpanel"]:visible .xterm-helper-textarea')).toBeFocused();

  page.once("dialog", (dialog) => dialog.accept());
  await centerTap(page.getByRole("button", { name: "Скрыть клавиатуру" }));
  await page.getByTestId("stop").scrollIntoViewIfNeeded();
  await page.getByTestId("stop").click();
  await expect(page.getByTestId("session-status")).toHaveText(/остановлена|завершена/);
  createdSession = undefined;
});
