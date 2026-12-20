import { expect, test, type BrowserContext, type Locator } from "@playwright/test";

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";
const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
const identity = process.env.E2E_USER ?? (local ? "demo" : "");
const password = process.env.E2E_PASSWORD ?? (local ? "demo1234" : "");

const offset = (row: Locator) => row.evaluate((el) => Math.round(el.scrollLeft));

test.skip(!identity || !password, "needs a seeded catalogue and a test account");
let cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];

test.beforeAll(async ({ request }) => {
  const login = await request.post("/api/auth/login", { data: { identity, password } });
  expect(login.ok()).toBeTruthy();
  cookies = (await request.storageState()).cookies;
});

test.beforeEach(async ({ page, context }) => {
  await context.addCookies(cookies);
  await page.goto("/scenarios");
});

test.describe("desktop catalogue carousels", () => {
  test.use({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });

  test("buttons cover the entire list and the focused row supports keyboard navigation", async ({ page }) => {
    const row = page.getByTestId("carousel-JUNIOR");
    const prev = page.getByTestId("carousel-prev-JUNIOR");
    const next = page.getByTestId("carousel-next-JUNIOR");
    const position = page.getByTestId("carousel-position-JUNIOR");
    await expect(prev).toBeDisabled();
    await expect(next).toBeEnabled();
    // The practice and recent-session sections can put the carousel below the fold.
    await row.scrollIntoViewIfNeeded();
    const initial = await position.innerText();
    await next.click();
    await expect.poll(() => offset(row)).toBeGreaterThan(0);
    await expect(position).not.toHaveText(initial);
    const count = await row.getByRole("listitem").count();
    let shown = await position.innerText();
    for (let i = 0; i < count && await next.isEnabled(); i++) {
      await next.click();
      await expect(position).not.toHaveText(shown);
      shown = await position.innerText();
    }
    await expect(next).toBeDisabled();
    await expect(row.getByRole("listitem").last()).toBeInViewport({ ratio: 0.9 });
    shown = await position.innerText();
    for (let i = 0; i < count && await prev.isEnabled(); i++) {
      await prev.click();
      await expect(position).not.toHaveText(shown);
      shown = await position.innerText();
    }
    await expect(prev).toBeDisabled();
    await expect(position).toHaveText(initial);

    await row.focus();
    await expect(row).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => offset(row)).toBeGreaterThan(0);
    await page.keyboard.press("End");
    await expect(next).toBeDisabled();
    await page.keyboard.press("ArrowLeft");
    await expect(next).toBeEnabled();
    await page.keyboard.press("Home");
    await expect(prev).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(row.getByRole("button", { name: /избранное:/ }).first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(row.getByRole("link").first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/scenarios\/[a-z0-9-]+$/);
  });

  test("a single match has no paging buttons and remains selectable in random mode", async ({ page }) => {
    await page.getByTestId("catalog-filters-toggle").click();
    await page.getByTestId("filter-regular").click();
    await page.getByRole("searchbox").fill("nginx-502-upstream");
    const section = page.getByTestId("level-SEARCH");
    await expect(section.getByRole("listitem")).toHaveCount(1);
    await expect(section.getByTestId("carousel-prev-SEARCH")).toHaveCount(0);
    await expect(section.getByTestId("carousel-next-SEARCH")).toHaveCount(0);
    const details = section.getByTestId("scenario-details");
    await expect(details).toHaveAttribute("href", /returnTo=/);
    await details.click();
    await expect(page.getByTestId("back-to-results")).toHaveAttribute("href", /q=nginx-502-upstream/);
    await page.getByTestId("back-to-results").click();
    await expect(page).toHaveURL(/q=nginx-502-upstream/);
    await page.getByRole("button", { name: /случай/i }).click();
    await page.getByTestId("spin").click();
    await expect(page.getByTestId("wheel-result").getByRole("link").first()).toHaveAttribute("href", /\/scenarios\/nginx-502-upstream\?returnTo=/);
  });
});

test.describe("touch catalogue carousels", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("mobile filters retain their selection when collapsed and can be reset", async ({ page }) => {
    const toggle = page.getByTestId("catalog-filters-toggle");
    const tutorials = page.getByTestId("filter-tutorial");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(tutorials).toBeHidden();
    await toggle.tap();
    await tutorials.tap();
    await expect(page).toHaveURL(/format=tutorial/);
    await toggle.tap();
    await expect(tutorials).toBeHidden();
    await expect(toggle).toContainText("1");
    await page.getByRole("button", { name: "Сбросить фильтры" }).tap();
    await expect(page).toHaveURL(/\/scenarios$/);
    await expect(toggle).not.toContainText("1");
  });

  test("a native horizontal swipe moves only the touched row", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "native touch dispatch uses Chromium's input protocol");
    const row = page.getByTestId("carousel-JUNIOR");
    const other = page.getByTestId("carousel-MIDDLE");
    await row.scrollIntoViewIfNeeded();
    const box = (await row.boundingBox())!;
    const y = Math.round(box.y + Math.min(box.height / 2, 100));
    const touch = await context.newCDPSession(page);
    try {
      for (let step = 0; step <= 8; step++) {
        const x = Math.round(box.x + box.width * (0.85 - 0.7 * step / 8));
        await touch.send("Input.dispatchTouchEvent", { type: step ? "touchMove" : "touchStart", touchPoints: [{ x, y }] });
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await touch.detach();
    }
    await expect.poll(() => offset(row)).toBeGreaterThan(30);
    expect(await offset(other)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
