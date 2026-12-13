import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const velocityRule = (css: string, selector: string) =>
  css.match(new RegExp(`^${selector.replace(/\./g, "\\.")}\\s*\\{[^}]*\\}`, "m"))?.[0] ?? "";

describe("Kanban Velocity dialog CSS", () => {
  it("uses defined dark-theme tokens for its readable summary and adjacent surfaces", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const summaryRule = velocityRule(css, ".kanban-velocity-summary");
    const valueRule = velocityRule(css, ".kanban-velocity-summary-value");
    const periodRule = velocityRule(css, ".kanban-velocity-summary-window");
    const chartRule = velocityRule(css, ".kanban-velocity-chart");
    const controlsRule = velocityRule(css, ".kanban-velocity-controls");

    expect(summaryRule).toContain("color: var(--text-soft);");
    expect(valueRule).toContain("color: var(--text-heading);");
    expect(periodRule).toContain("color: var(--text-heading);");
    expect(valueRule).toContain("font-size: 0.95rem;");
    expect(velocityRule(css, ".kanban-velocity-summary-metrics")).toContain("flex-wrap: wrap;");
    expect(chartRule).toContain("background: var(--bg-surface);");
    expect(controlsRule).toContain("background: var(--bg-surface-soft);");
    expect(velocityRule(css, ".kanban-velocity-controls-row")).toContain("flex-wrap: wrap;");
    expect(velocityRule(css, ".kanban-velocity-controls-row")).toContain(
      "justify-content: space-between;",
    );
    expect(velocityRule(css, ".kanban-velocity-period-controls button:disabled")).toContain(
      "cursor: not-allowed;",
    );
    expect(css).not.toMatch(/--(?:muted-text|text-color|surface(?:-muted)?)/);
  });
});
