import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ChangelogPage from "@/app/changelog/page";

const { user } = vi.hoisted(() => ({ user: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("next/navigation", () => ({ usePathname: () => "/changelog", useRouter: () => ({}) }));

describe("public changelog", () => {
  it("offers a working index and a demo without requiring an account or exposing the private catalogue", async () => {
    user.mockResolvedValue(null);
    const html = renderToStaticMarkup(await ChangelogPage());
    expect(html).toContain("<h1>Что нового</h1>");
    expect(html).toContain("Game of Incidents 1.0");
    expect(html).toContain("Открыть Grafana");
    expect(html).toContain("Пример сессии");
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('href="/sessions/');
    expect(html).not.toContain('href="/scenarios/');
    const editions = Array.from(html.matchAll(/<article[^>]* id="([^"]+)"/g), (match) => match[1]);
    expect(editions.length).toBeGreaterThanOrEqual(3);
    expect(editions).toEqual([...new Set(editions)].sort().reverse());
    for (const id of editions) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toContain(`dateTime="${id}"`);
    }
  });

  it("keeps app navigation and personal history available when signed in", async () => {
    user.mockResolvedValue({ username: "testuser", role: "user" });
    const html = renderToStaticMarkup(await ChangelogPage());
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="/history"');
    expect(html).not.toContain('href="/login"');
    expect(html).not.toContain('href="/admin"');
  });
});
