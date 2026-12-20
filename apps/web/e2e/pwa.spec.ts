import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201";

async function fixture(version: string): Promise<{ server: Server; origin: string; setVersion: (next: string) => void }> {
  let activeVersion = version;
  const workerSource = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
  const publicFiles: Record<string, { file: string; type: string }> = {
    "/offline.html": { file: "offline.html", type: "text/html; charset=utf-8" },
    "/icons/icon-192.png": { file: "icons/icon-192.png", type: "image/png" },
    "/icons/icon-512.png": { file: "icons/icon-512.png", type: "image/png" },
    "/icons/apple-touch-icon.png": { file: "icons/apple-touch-icon.png", type: "image/png" },
    "/icons/icon-maskable-512.png": { file: "icons/icon-maskable-512.png", type: "image/png" },
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://fixture").pathname;
    if (path === "/sw.js") {
      res.setHeader("content-type", "application/javascript");
      res.setHeader("cache-control", "no-store");
      res.end(workerSource.replace('const VERSION = "goi-public-v3";', `const VERSION = "goi-public-${activeVersion}";`));
      return;
    }
    if (path === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write("event: ready\ndata: connected\n\n");
      return;
    }
    const asset = publicFiles[path];
    if (asset) {
      res.writeHead(200, { "content-type": asset.type });
      res.end(readFileSync(resolve(process.cwd(), "public", asset.file)));
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end('<!doctype html><title>fixture</title><label>Набор команды <textarea id="command"></textarea></label><div id="events">connecting</div><script>const source=new EventSource("/events");source.onopen=()=>document.querySelector("#events").textContent="open";source.onerror=()=>document.querySelector("#events").textContent="closed";</script>');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("fixture failed to bind");
  return { server, origin: `http://127.0.0.1:${addr.port}`, setVersion: (next) => { activeVersion = next; } };
}

test("PWA public shell is available to signed-out users", async ({ page, baseURL }) => {
  const manifest = await page.request.get(`${baseURL}/manifest.webmanifest`);
  expect(manifest.ok()).toBeTruthy();
  expect(manifest.headers()["content-type"]).toContain("manifest+json");
  const data = await manifest.json();
  expect(data).toMatchObject({ id: "/", start_url: "/scenarios", scope: "/", display: "standalone", short_name: "GOI" });
  for (const icon of data.icons) expect((await page.request.get(`${baseURL}${icon.src}`)).ok()).toBeTruthy();
  const worker = await page.request.get(`${baseURL}/sw.js`);
  expect(worker.ok()).toBeTruthy();
  expect(worker.headers()["content-type"]).toContain("javascript");
  expect(await worker.text()).toContain("goi-public-v3");
  await page.goto(baseURL!);
  await expect(page).toHaveURL(/\/$/);
});

test("offline document is public and contains retry action", async ({ page, baseURL }) => {
  const response = await page.request.get(`${baseURL}/offline.html`);
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toContain("Повторить");
});

test("worker caches only its public shell and supplies offline navigation after a network error", async ({ page, context }) => {
  const worker = await page.request.get(`${base}/sw.js`);
  expect(worker.ok()).toBeTruthy();
  await page.goto(`${base}/scenarios`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await context.setOffline(true);
  await page.reload().catch(() => {});
  await expect(page.getByText("Нет связи")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Повторить" })).toBeVisible();
  await context.setOffline(false);
});

test("worker does not substitute API, Grafana, auth errors, or non-navigation requests", async ({ page, context }) => {
  await page.goto(`${base}/login`);
  const results = await page.evaluate(async () => {
    const paths = ["/api/health", "/grafana/test", "/login"];
    const out: string[] = [];
    for (const path of paths) {
      try { out.push((await fetch(path, { headers: { accept: "application/json" } })).headers.get("content-type") ?? ""); }
      catch { out.push("network-error"); }
    }
    return out;
  });
  expect(results.slice(0, 2)).not.toContain("text/html");
  await context.setOffline(true);
  const api = await page.evaluate(async () => { try { return (await fetch("/api/health")).status; } catch { return 0; } });
  expect(api).toBe(0);
  await context.setOffline(false);
});

test("isolated worker update waits for two windows, then supports A to B to A rollback", async ({ browser }) => {
  const a = await fixture("test-a");
  try {
    const context = await browser.newContext({ serviceWorkers: "allow" });
    const first = await context.newPage();
    const second = await context.newPage();
    await first.goto(a.origin);
    await first.evaluate(() => navigator.serviceWorker.register("/sw.js"));
    await first.evaluate(() => navigator.serviceWorker.ready);
    await first.reload();
    await first.locator("#command").fill("printf in-progress");
    await expect(first.locator("#events")).toHaveText("open");
    await second.goto(a.origin);
    await second.reload();
    await expect.poll(() => second.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    a.setVersion("test-b");
    await first.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r?.update(); });
    await expect.poll(() => first.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? "none")).toBe("installed");
    expect(await first.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain("/sw.js");
    await expect(first.locator("#command")).toHaveValue("printf in-progress");
    await expect(first.locator("#events")).toHaveText("open");
    await expect(second.locator("#events")).toHaveText("open");
    expect(await first.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    expect(await first.evaluate(() => caches.keys().then((keys) => keys.includes("goi-public-test-a")))).toBe(true);
    await first.close();
    await second.close();
    const activateB = await context.newPage();
    await activateB.goto(a.origin);
    await activateB.reload();
    await expect.poll(() => activateB.evaluate(() => caches.keys().then((keys) => keys.includes("goi-public-test-b")))).toBe(true);
    await expect.poll(() => activateB.evaluate(() => caches.keys().then((keys) => keys.includes("goi-public-test-a")))).toBe(false);
    // Change the served bytes only once a B-controlled page is open. An update
    // during first navigation can activate before the new client is controlled.
    const rollback = activateB;
    a.setVersion("test-a");
    await expect.poll(() => rollback.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    await rollback.evaluate(async () => { const r = await navigator.serviceWorker.ready; await r.update(); });
    await expect.poll(() => rollback.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? "none")).toBe("installed");
    await rollback.close();
    const verifyRollback = await context.newPage();
    await verifyRollback.goto(a.origin);
    await verifyRollback.reload();
    await expect.poll(() => verifyRollback.evaluate(() => caches.keys().then((keys) => keys.includes("goi-public-test-a")))).toBe(true);
    await expect.poll(() => verifyRollback.evaluate(() => caches.keys().then((keys) => keys.includes("goi-public-test-b")))).toBe(false);
    await verifyRollback.close();
    await context.close();
  } finally {
    await new Promise<void>((resolve) => a.server.close(() => resolve()));
  }
});

test("logout hides the old session and a second test user gets a fresh PWA session", async ({ page }) => {
  const target = new URL(base);
  expect(["localhost", "127.0.0.1", "::1"], "test account creation is restricted to loopback").toContain(target.hostname);
  const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`.slice(0, 20);
  const users = [`pwa_a_${suffix}`, `pwa_b_${suffix}`];
  for (const username of users) {
    await page.goto(`${base}/register`);
    await page.getByLabel("Имя пользователя").fill(username);
    await page.getByLabel("Пароль").fill(`Local-${crypto.randomUUID()}`);
    await page.getByRole("button", { name: "Создать аккаунт" }).click();
    await expect(page).toHaveURL(/\/scenarios/);
    await expect(page.locator(`[title="${username}"]`)).toBeVisible();
    if (username === users[0]) {
      await page.getByRole("button", { name: "Выйти" }).click();
      await expect(page).toHaveURL(/\/login/);
      await page.goBack();
      await expect(page.locator(`[title="${username}"]`)).toHaveCount(0);
      const denied = await page.request.get(`${base}/api/v1/me`);
      expect(denied.status()).toBe(401);
    }
  }
  await expect(page.locator(`[title="${users[1]}"]`)).toBeVisible();
  // Simulate server-side revocation with no local logout marker.
  await page.context().clearCookies();
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator(`[title="${users[1]}"]`)).toHaveCount(0);
});
