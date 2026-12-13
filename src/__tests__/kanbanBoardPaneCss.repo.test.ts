import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Kanban board CSS", () => {
  it("gives Epics more desktop width than Lanes and scopes the filter groups", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const filterPanelRule = css.match(/\.kanban-filter-panel\s*\{[^}]*\}/)?.[0] ?? "";
    expect(filterPanelRule).toContain(
      "grid-template-columns: minmax(340px, 1.5fr) minmax(220px, 0.65fr) minmax(150px, 200px);",
    );
    expect(css).toContain(".kanban-filter-group--lanes,");
    expect(css).toContain(".kanban-filter-group--assignee");
  });

  it("keeps selection an outline and never colors cards for overlays", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    expect(css.match(/\.kanban-card\s*\{[^}]*\}/)?.[0]).toContain("border-left-width: 3px;");
    const selected = css.match(/\.kanban-card\.selected\s*\{[^}]*\}/)?.[0];
    expect(selected).toContain("outline:");
    expect(selected).not.toContain("border-color");
    expect(css).not.toMatch(/\.kanban-card\.is-(blocked|qa-failed|high-risk|running)/);
  });

  it("keeps compact balanced outer gutters and a tight top inset without changing internal spacing", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const paneRule = css.match(/\.kanban-board-pane\s*\{[^}]*\}/)?.[0] ?? "";
    const lanesRule = css.match(/\.kanban-lanes\s*\{[^}]*\}/)?.[0] ?? "";
    const laneCardsRule = css.match(/\.kanban-lane-cards\s*\{[^}]*\}/)?.[0] ?? "";

    expect(paneRule).toContain("padding: 2px 4px 12px;");
    expect(lanesRule).toContain("gap: 10px;");
    expect(laneCardsRule).toContain("padding: 8px;");
  });

  it("scopes compact footer and empty signal styles to board cards", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    expect(css).toMatch(/\.kanban-card \.kanban-card-title-row\s*\{[^}]*flex-wrap: nowrap;/);
    expect(css).toMatch(/\.kanban-card > \.kanban-card-overlays:empty\s*\{[^}]*display: none;/);
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions\s*\{[^}]*gap: 4px;[^}]*padding-top: 4px;[^}]*flex-wrap: nowrap;/,
    );
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions > \.kanban-card-action-buttons\s*\{[^}]*display: flex;[^}]*justify-content: flex-end;[^}]*flex-wrap: wrap;[^}]*min-width: 0;[^}]*margin-left: auto;/,
    );
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions \.compact-button\s*\{[^}]*padding: 3px 7px;/,
    );
    expect(css).toMatch(
      /\.kanban-card-title\s*\{[^}]*width: 100%;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/,
    );
  });
});
