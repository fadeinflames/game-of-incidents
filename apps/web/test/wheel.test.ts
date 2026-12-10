import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Wheel } from "@/components/wheel";

function renderWheel(count: number) {
  const scenarios = Array.from({ length: count }, (_, i) => ({ id: String(i), title: `Случай ${i}`, difficulty: "MIDDLE" as const }));
  const result = vi.fn(() => createElement("a", { href: "/scenarios/test" }, "Открыть сценарий"));
  return { html: renderToStaticMarkup(createElement(Wheel, { scenarios, render: result })), result };
}

describe("Wheel", () => {
  it.each([[1, "сценарий"], [12, "сценариев"], [21, "сценарий"], [44, "сценария"]] as const)(
    "names a pool of %i before announcing any result", (n, noun) => {
      const { html, result } = renderWheel(n);
      expect(html).toContain(`В розыгрыше ${n} ${noun}.`);
      expect(html).toContain('role="status"');
      expect(html).toContain("Крутить колесо");
      expect(result).not.toHaveBeenCalled();
    },
  );

  it("does not offer to spin an empty pool", () => {
    const { html } = renderWheel(0);
    expect(html).toContain("нечего крутить");
    expect(html).not.toContain("<button");
  });
});
