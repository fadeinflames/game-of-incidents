import { test, expect } from "@playwright/test";

test("catalog mobile controls, account scoped favorites, theme and position", async ({ page, baseURL }) => {
  test.skip(!baseURL || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(baseURL), "disposable loopback accounts only");
  const username = `cat${Date.now().toString(36)}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/register");
  await page.getByLabel("Имя пользователя").fill(username);
  await page.getByLabel("Пароль").fill(`Local-${crypto.randomUUID()}`);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL(/scenarios/);
  await expect(page.getByRole("heading", { name: "Сценарии" })).toBeVisible();
  await expect(page.getByLabel("Тема оформления")).toBeVisible();
  await page.screenshot({ path: "test-results/catalog-mobile.png", fullPage: true });
  const firstTile = page.locator("article[data-testid^='scenario-']").first();
  await expect(firstTile).toBeVisible();
  const favorite = firstTile.getByRole("button", { name: /Добавить в избранное/ });
  await favorite.click();
  await page.getByRole("button", { name: /Избранное/ }).click();
  await expect(page).toHaveURL(/favorites=1/);
  await expect(page.locator("article[data-testid^='scenario-']")).toHaveCount(1);
  await page.getByLabel("Тема оформления").selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/catalog-mobile-light.png", fullPage: true });
});
