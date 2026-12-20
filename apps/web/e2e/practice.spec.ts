import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:13201";
test.skip(!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(base), "Local disposable database only");
const route = "/api/v1/warmups";
async function register(client: APIRequestContext) {
  const signup = await client.post("/api/auth/register", {
    data: { username: "wm-" + randomUUID().slice(0, 12), password: "Lab-" + randomUUID() },
  });
  expect(signup.status()).toBeLessThan(300);
}
async function data(client: APIRequestContext, path = route) {
  const res = await client.get(path);
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const envelope = await res.json();
  expect(envelope.version).toBe(1);
  return envelope.data;
}

test("v1, atomic retry, revision, owner isolation, independent review and no training side effects", async ({ request, page }) => {
  expect((await request.get(route)).status()).toBe(401);
  await register(request);
  expect((await data(request, "/api/v1/me")).capabilities.warmups).toBe(1);
  const snapshot = await data(request, "/api/v1/history");
  const before = (await data(request)).items;
  const question = (await data(request, route + "?id=traffic&variant=a")).question;
  expect(JSON.stringify(question)).not.toMatch(/"(expected|correct|answer|explanation|evidence|answerExplanations|correctExplanation)"/);
  const answer = { id: question.id, step: question.step, revision: question.revision, variant: "a", selected: ["equal-zones"], submissionId: randomUUID() };
  const submit = (body: object) => request.post(route, { data: body });
  expect((await request.post(route, { headers: { Origin: "https://foreign.example" }, data: answer })).status()).toBe(403);
  expect((await submit({ ...answer, revision: 0 })).status()).toBe(409);
  expect((await submit({ ...answer, selected: ["<script>"] })).status()).toBe(400);
  expect((await submit({ ...answer, selected: ["0".repeat(4096)] })).status()).toBe(413);
  const [a, b] = await Promise.all([submit(answer), submit(answer)]);
  const first = await a.json();
  expect(first).toEqual(await b.json());
  expect(first.data.feedback).toMatchObject({ correct: false, queued: true, independent: true });
  expect(first.data.feedback.explanation).toContain("вес");
  expect((await submit({ ...answer, selected: ["zone-half"] })).status()).toBe(409);
  expect((await submit({ ...answer, submissionId: randomUUID() })).status()).toBe(409);
  const queued = (await data(request)).items;
  expect(queued[0]).toMatchObject({ answered: 1, correct: 0, review: "b" });
  expect(queued.slice(1)).toEqual(before.slice(1));
  await register(page.request);
  expect((await data(page.request)).items).toEqual(before);
  const reviewed = await submit({ ...answer, step: 2, selected: ["zone-half"], submissionId: randomUUID() });
  expect((await reviewed.json()).data.feedback).toMatchObject({ correct: true, independent: false, queued: true });
  const alternate = await submit({ ...answer, step: 3, variant: "b", selected: ["zone-large"], submissionId: randomUUID() });
  expect((await alternate.json()).data.feedback).toMatchObject({ correct: true, independent: true, queued: false });
  expect(await (await submit(answer)).json()).toEqual(first);
  expect((await data(request)).items[0]).toMatchObject({ answered: 3, correct: 1, review: null });
  expect((await data(request, "/api/v1/history")).items).toEqual(snapshot.items);
  expect((await data(request, "/api/v1/me")).activeSession).toBeNull();
});

test("mobile catalogue, themes, eight exercises, partial answer and lost acknowledgement", async ({ page }, testInfo) => {
  page.setDefaultTimeout(9000);
  await register(page.request);
  const el = (name: string) => page.getByTestId("practice-" + name);
  await page.goto("/scenarios", { waitUntil: "networkidle" });
  for (const [label, mode] of [["Тёмная", "dark"], ["Светлая", "light"], ["Системная", "system"]]) {
    await page.getByRole("group", { name: "Тема оформления" }).getByRole("button", { name: label }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    if (process.env.GOI_SCREENSHOTS) await page.screenshot({ path: process.env.GOI_SCREENSHOTS + "/" + testInfo.project.name + "-" + mode + ".png", scale: "css" });
  }
  // WebKit can forward fetches through the worker outside Playwright's network routing.
  // Discard the first actual acknowledgement at the UI boundary in both engines.
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === "POST" && input === "/api/v1/warmups" && response.ok) {
        window.fetch = fetch;
        throw new TypeError("Test: response lost after successful POST");
      }
      return response;
    };
  });
  for (const [id, variants] of [
    ["traffic", [["zone-only"], ["zone-large"]]],
    ["statuses", [["503"], ["500"]]],
    ["selector", [["B"], ["B", "A"]]],
    ["attempts", [["u2", "n3"], ["n3", "u3"]]],
  ] as const) {
    await page.getByText("Выбрать навык", { exact: true }).click();
    await el("task-" + id).click();
    for (const [i, selected] of variants.entries()) {
      if (i > 0) await el("other-example").click();
      await expect(el(i === 0 ? "variant-a" : "variant-b")).toBeVisible();
      for (const value of selected) {
        if (id === "selector") await el("line-choice-selector-" + value.toLowerCase()).click();
        else await el("option-" + value).click();
      }
      await expect(el("submit")).toBeEnabled();
      await el("submit").click();
      if (id === "traffic" && i === 0) await el("retry-submit").click();
      const wrong = (id === "traffic" && i === 0) || (id === "statuses" && i === 1);
      await expect(el("feedback")).toContainText(wrong ? "Проверьте" : "Верно");
      await expect(page.locator("[data-evidence=true]").first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    await el("close").click();
  }
  const tasks = (await data(page.request)).items;
  expect(tasks.map((item: { answered: number }) => item.answered)).toEqual([2, 2, 2, 2]);
  expect(tasks.map((item: { correct: number }) => item.correct)).toEqual([1, 1, 2, 2]);
  expect((await data(page.request, "/api/v1/history")).items).toEqual([]);
  expect(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key =>
    (await (await caches.open(key)).keys()).map(entry => new URL(entry.url).pathname)))).flat().filter(url => url.includes("/api/")))).toEqual([]);
});
