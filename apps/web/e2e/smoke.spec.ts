import { expect, test } from "@playwright/test";

test.describe("local smoke", () => {
  test.skip(process.env.WOM_SMOKE !== "1", "requires the local smoke profile");

  test("production pages hydrate under per-request CSP and footer links are easy to tap", async ({ page, request }) => {
    const sitemap = await request.get("/sitemap.xml");
    expect(await sitemap.text()).toContain("https://smoke.example.test/changelog");
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        document.documentElement.dataset.blocked = event.violatedDirective;
      });
    });
    const nonces = new Set<string>();
    for (const path of ["/", "/login", "/register", "/changelog", "/login"]) {
      const response = await page.goto(path);
      const policy = response?.headers()["content-security-policy"] ?? "";
      const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      nonces.add(nonce!);
      if (path === "/login") await expect(page.locator("form[data-hydrated=true]")).toBeVisible();
      expect(await page.locator("html").getAttribute("data-blocked")).toBeNull();
      if (path === "/") {
        const links = page.locator("footer nav a");
        expect(await links.count()).toBeGreaterThan(2);
        for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(32);
      }
    }
    expect(nonces.size).toBe(5);
  });

  test("searches the seeded Grafana cases and matches literal punctuation in both lists", async ({ page }) => {
    const login = await page.request.post("/api/auth/login", { data: { identity: "demo", password: "demo1234" } });
    expect(login.ok()).toBe(true);
    await page.goto("/scenarios?q=графана");
    await expect(page.locator('[data-testid^="grafana-capacity-"]')).toHaveCount(4);
    await expect(page.getByTestId("grafana-capacity-silent-pager")).toContainText("свободно 2");
    const results = page.locator("li[data-slug]");
    const slugs = () => results.evaluateAll((items) => items.map(item => item.getAttribute("data-slug")));
    const monitored = ["blind-monitoring", "redial-storm", "silent-pager", "zone-isolation"];
    expect((await slugs()).slice(0, 4).sort()).toEqual(monitored);
    await page.goto("/scenarios?grafana=1");
    expect((await slugs()).sort()).toEqual(monitored);
    await page.goto("/scenarios?available=1");
    await expect(page.getByText(/Показаны сценарии со свободными слотами/)).toBeVisible();
    await expect(page.getByTestId("scenario-nginx-502-upstream")).toBeAttached();
    for (const [q, first] of [
      ["502 nginx", "nginx-502-upstream"], ["полный диск", "disk-full"], ["диска", "disk-full"],
      ["потерянные в днс", "lost-in-dns"], ["сломанные пробы", "broken-probes"],
      ["broken-probes-tutorial", "broken-probes-tutorial"],
    ]) {
      await page.goto(`/scenarios?q=${encodeURIComponent(q)}`);
      await expect(results.first().getByTestId("scenario-details")).toHaveAttribute("href", new RegExp(`^/scenarios/${first}\\?`));
    }
    await page.goto("/scenarios?q=kubernetes");
    const kubernetes = (await slugs()).sort();
    expect(kubernetes).toContain("broken-probes");
    await page.goto("/scenarios?q=k8s");
    expect((await slugs()).sort()).toEqual(kubernetes);
    await page.goto("/scenarios?format=tutorial");
    expect((await slugs()).every(slug => slug?.endsWith("-tutorial"))).toBe(true);
    await expect(results.first().getByTestId("scenario-details")).toHaveAttribute("href", /-tutorial\?returnTo=/);
    await page.goto("/scenarios");
    const outcome = (value: string) => page.waitForRequest(req =>
      req.url().endsWith("/api/catalog/events") && req.postData() === JSON.stringify({ action: value }));
    const empty = outcome("empty");
    await page.getByRole("searchbox").fill("заведомонетсовпадений");
    expect((await empty).headers().referer ?? "").toBe("");
    const recovered = outcome("recovered");
    await page.getByRole("searchbox").fill("nginx 502");
    await results.first().getByTestId("scenario-details").click();
    await recovered;
    await expect(page.getByTestId("back-to-results")).toBeVisible();
    await page.goto("/history?q=502+отдает+nginx");
    await expect(page.locator("a[href='/sessions/smoke-legacy-history']").first()).toBeAttached();
    for (const q of ["%25", "_"]) {
      await page.goto(`/history?q=${q}`);
      await expect(page.getByTestId("history-empty-filtered")).toBeVisible();
      await page.goto(`/admin/users?q=${q}`);
      await expect(page.locator("table")).toContainText("Никого не нашли.");
    }
  });
});
