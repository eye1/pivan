import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const velocityRule = (css: string, selector: string) =>
  css.match(new RegExp(`${selector.replace(/\./g, "\\.")}\\s*\\{[^}]*\\}`))?.[0] ?? "";

describe("Kanban Velocity dialog CSS", () => {
  it("uses defined dark-theme tokens for its readable summary and adjacent surfaces", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const summaryRule = velocityRule(css, ".kanban-velocity-summary");
    const countRule = velocityRule(css, ".kanban-velocity-summary-completions");
    const executionTimeRule = velocityRule(css, ".kanban-velocity-summary-execution-time");
    const chartRule = velocityRule(css, ".kanban-velocity-chart");
    const controlsRowRule = velocityRule(css, ".kanban-velocity-controls-row");
    const periodControlsDisabledRule = velocityRule(
      css,
      ".kanban-velocity-period-controls button:disabled",
    );

    expect(summaryRule).toContain("color: var(--text-soft);");
    expect(countRule).toContain("color: var(--text-soft);");
    expect(executionTimeRule).toContain("color: var(--text-heading);");
    expect(chartRule).toContain("background: var(--bg-surface);");
    expect(controlsRowRule).toContain("justify-content: space-between;");
    expect(css).toContain(".kanban-velocity-controls,");
    expect(css).toContain(".kanban-velocity-period-controls {");
    expect(css).toContain("background: var(--bg-surface-soft);");
    expect(periodControlsDisabledRule).toContain("cursor: not-allowed;");
    expect(css).not.toMatch(/--(?:muted-text|text-color|surface(?:-muted)?)/);
  });
});
