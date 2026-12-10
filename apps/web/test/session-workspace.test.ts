import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionWorkspace } from "@/components/session-workspace";

function render(wide: boolean) {
  return renderToStaticMarkup(createElement(
    SessionWorkspace,
    {
      wide,
      reference: createElement("aside", { "data-testid": "reference" }, "Справка"),
      children: [createElement("aside", { key: "brief", id: "session-brief-pane" }, "Бриф"),
        createElement("section", { key: "terminal", "data-testid": "terminal" }, "Терминал")],
    },
  ));
}

describe("session workspace layout", () => {
  it("keeps the resizable three-column desktop grid when the brief is visible", () => {
    const html = render(false);
    expect(html).toContain("lg:grid-cols-[var(--brief-width)_1.5rem_minmax(0,1fr)]");
    expect(html).toContain('data-testid="terminal"');
    expect(html).toContain('data-testid="reference"');
  });

  it("hides only the desktop brief and reference while keeping the terminal in the same grid", () => {
    const html = render(true);
    expect(html).toContain("lg:grid-cols-[minmax(0,1fr)]");
    expect(html.match(/contents lg:hidden/g)).toHaveLength(2);
    expect(html).not.toContain("xl:grid-cols-[minmax(0,1fr)_clamp(18rem,21%,30rem)]");
    expect(html).toContain('data-testid="terminal"');
    expect(html).toContain('data-testid="reference"');
    expect(html).not.toContain("lg:col-span-full");
  });
});
