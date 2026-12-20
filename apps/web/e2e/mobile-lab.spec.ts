import { expect, test, type Page } from "@playwright/test";

/**
 * Live, isolated training rehearsal. Requires a loopback-only server with the real
 * orchestrator and nginx-502-upstream scenario. See ../docs/GOI_LIVE_LAB.md.
 * The repair command is supplied at runtime so incident answers are not stored in source.
 */
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201";
const enabled = process.env.GOI_LIVE_LAB === "1";
const command = process.env.GOI_LAB_FIX_COMMAND;
const ownedSessions = new Map<string, string>();

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const url = ownedSessions.get(testInfo.project.name);
  if (!url) return;
  const id = url.match(/\/sessions\/([^/?#]+)/)?.[1];
  if (id) {
    const response = await page.request.delete(`/api/sessions/${id}`, { headers: { Origin: base } }).catch(() => null);
    if (response && !response.ok() && response.status() !== 404) throw new Error("Cleanup of this test session was not confirmed");
  }
});

async function enterCommand(page: Page, text: string) {
  const panel = page.locator('[role="tabpanel"]:visible');
  await expect(panel.locator(".xterm-helper-textarea")).toBeVisible();
  await panel.locator(".xterm-helper-textarea").focus();
  await page.waitForTimeout(1_500); // ws open precedes Docker exec shell prompt by about one second
  await page.keyboard.type(text, { delay: 18 });
  await page.keyboard.press("Enter");
}

async function closeInstallTip(page: Page) {
  const close = page.getByRole("complementary", { name: "Установка GOI" }).getByRole("button", { name: "Закрыть" });
  if (await close.isVisible().catch(() => false)) await close.click();
}

/**
 * This suite is intentionally dormant unless GOI_LIVE_LAB=1 is set. The test
 * still independently rejects every non-loopback origin before making requests.
 */
test.skip(!enabled, "Set GOI_LIVE_LAB=1 to explicitly enable the isolated live lab");

test("live isolated Nginx 502 attempt, terminal workflow, grading and desktop history", async ({ page }, testInfo) => {
  test.skip(!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(base), "GOI live lab is restricted to localhost");
  test.skip(!command, "Supply the reviewed repair command as GOI_LAB_FIX_COMMAND at run time");
  test.setTimeout(120_000);
  const screens = process.env.GOI_SCREENSHOTS;
  const username = `live-${testInfo.project.name.slice(0, 3)}-${Date.now().toString(36)}`;
  const password = `Goi-${crypto.randomUUID()}-Local`;
  let terminalOutput = "";
  page.on("websocket", socket => socket.on("framereceived", frame => {
    const payload = frame.payload;
    if (!socket.url().includes("/ws/term/")) return;
    if (typeof payload === "string") terminalOutput += payload;
    else if (Buffer.isBuffer(payload)) terminalOutput += payload.toString("utf8");
    terminalOutput = terminalOutput.slice(-8192);
  }));
  const register = await page.request.post("/api/auth/register", { data: { username, password } });
  expect(register.ok(), await register.text()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/scenarios?q=502", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await closeInstallTip(page);
  const search = page.locator("#scenario-search");
  await expect(search).toBeVisible({ timeout: 10_000 });
  await expect(search).toHaveValue("502");
  await expect(page).toHaveURL(/[?&]q=502/);
  await page.getByTestId("scenario-nginx-502-upstream").getByTestId("scenario-details").click();
  await expect(page.getByRole("heading", { name: /Nginx отдаёт 502/i })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const started = page.waitForResponse(r => r.url().endsWith("/api/sessions") && r.request().method() === "POST", { timeout: 15_000 });
  await page.getByTestId("start-session").click();
  expect((await started).status()).toBeLessThan(300);
  await expect(page).toHaveURL(/\/sessions\//, { timeout: 60_000 });
  ownedSessions.set(testInfo.project.name, page.url());
  await expect(page.getByTestId("terminal-status")).toHaveText("подключён", { timeout: 90_000 });
  const sessionUrl = page.url();
  if (screens) await page.screenshot({ path: `${screens}/live-${testInfo.project.name}-attempt.png` });

  // Confirm the starting failure directly from the actual lab shell.
  await enterCommand(page, "curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1");
  await expect.poll(() => terminalOutput.includes("502"), { timeout: 15_000 }).toBe(true);

  // Keep the first PTY following its logs while using the second PTY for diagnosis.
  await enterCommand(page, "sudo tail -f /var/log/nginx/error.log");
  await page.getByRole("button", { name: "Открыть терминал" }).click();
  await expect(page.getByRole("tab", { name: "Терминал 2" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[role="tabpanel"]:visible').getByTestId("terminal-status")).toHaveText("подключён", { timeout: 30_000 });
  const second = page.locator('[role="tabpanel"]:visible .xterm-helper-textarea');
  await enterCommand(page, "stty size");
  await page.setViewportSize({ width: 390, height: 430 });
  await expect(page.locator('[role="tabpanel"]:visible .xterm-screen')).toBeVisible();
  await page.getByRole("button", { name: "Открыть терминал" }).click();
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Открыть терминал" })).toBeDisabled();

  await page.getByRole("tab", { name: "Терминал 2" }).click();
  await second.focus();
  // Grading can complete while the participant is typing in an existing PTY.
  const checkButton = page.locator("[data-terminal-workspace]").getByRole("button", { name: "Проверить", exact: true });
  await expect(checkButton).toBeVisible();
  const firstCheckResponse = page.waitForResponse(response => response.url().endsWith(`/api/sessions/${sessionUrl.split("/").at(-1)}/check`) && response.request().method() === "POST");
  await checkButton.click();
  await page.keyboard.type(" ");
  const firstCheck = await firstCheckResponse;
  expect((await firstCheck.json()).result?.passed).toBe(false);
  expect(firstCheck.ok()).toBe(true);
  await expect(page.getByTestId("check-result")).toBeVisible({ timeout: 45_000 });

  await expect(page.locator('[role="tabpanel"]:visible .xterm-helper-textarea')).toBeFocused();
  const fix = page.locator('[role="tabpanel"]:visible .xterm-helper-textarea');
  await fix.focus();
  await fix.pressSequentially(`${command} && echo goi-live-""done`, { delay: 6 });
  await fix.press("Enter");
  await expect.poll(() => terminalOutput.includes("goi-live-done"), { timeout: 30_000 }).toBe(true);
  const successfulCheckResponse = page.waitForResponse(response => response.url().endsWith(`/api/sessions/${sessionUrl.split("/").at(-1)}/check`) && response.request().method() === "POST");
  await checkButton.click();
  const successfulCheck = await successfulCheckResponse;
  const checkBody = await successfulCheck.json();
  expect(checkBody.result?.passed ?? checkBody.passed).toBe(true);
  await expect(page.getByTestId("check-result")).toContainText("Решено", { timeout: 60_000 });
  ownedSessions.delete(testInfo.project.name);
  if (screens) await page.getByTestId("check-result").screenshot({ path: `${screens}/live-${testInfo.project.name}-passed.png` });

  await expect(page.getByRole("region", { name: "Разбор" })).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 1365, height: 900 });
  await page.waitForLoadState("networkidle");
  await page.goto("/history");
  await expect(page.locator(`a[href^="${new URL(sessionUrl).pathname}"]:visible`).filter({ hasText: /Nginx отдаёт 502/i }).first()).toBeVisible();
  if (screens) await page.screenshot({ path: `${screens}/live-${testInfo.project.name}-history.png`, fullPage: true });

  // Start on desktop and resume the same server-side attempt on the phone-sized viewport.
  await page.goto("/scenarios/nginx-502-upstream", { waitUntil: "networkidle" });
  await closeInstallTip(page);
  await page.getByTestId("start-session").click();
  await expect(page).toHaveURL(/\/sessions\//, { timeout: 60_000 });
  const desktopStartedUrl = page.url();
  ownedSessions.set(testInfo.project.name, desktopStartedUrl);
  const desktopStartedId = desktopStartedUrl.split("/").at(-1);
  const me = await page.request.get("/api/v1/me", { headers: { "Cache-Control": "no-store" } });
  expect(me.ok()).toBe(true);
  expect((await me.json()).data.activeSession.id).toBe(desktopStartedId);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/scenarios", { waitUntil: "networkidle" });
  await page.locator(`a[href="/sessions/${desktopStartedId}"]:visible`).first().click();
  await expect(page).toHaveURL(desktopStartedUrl);
  await expect(page.getByTestId("session-status")).toBeVisible();
  const resumedMe = await page.request.get("/api/v1/me", { headers: { "Cache-Control": "no-store" } });
  expect((await resumedMe.json()).data.activeSession.id).toBe(desktopStartedId);
  page.once("dialog", dialog => dialog.accept());
  await page.getByTestId("stop").click();
  await expect(page.getByText(/Разбор/i).first()).toBeVisible({ timeout: 30_000 });
  ownedSessions.delete(testInfo.project.name);
});
