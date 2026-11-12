import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("ReadOnlyDiffViewer syntax CSS", () => {
  const css = readFileSync(resolve(__dirname, "../styles/90-pi-panel.css"), "utf-8");

  it("keeps wrapping and table sizing scoped to explicit opt-ins while retaining the shared pre default", () => {
    expect(css).toMatch(/\.read-only-diff-viewer pre\s*\{[^}]*white-space:\s*pre;/);
    expect(css).toMatch(
      /\.read-only-diff-viewer--git-wrap table,\s*\.read-only-diff-viewer--wrap table\s*\{[^}]*width:\s*100%;[^}]*table-layout:\s*fixed;/,
    );
    expect(css).toMatch(
      /\.read-only-diff-viewer--git-wrap \.read-only-diff-text pre,\s*\.read-only-diff-viewer--wrap \.read-only-diff-text pre\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/,
    );
    expect(css).toMatch(
      /\.read-only-diff-viewer--wrap \.read-only-diff-marker\s*\{[^}]*vertical-align:\s*top;[^}]*white-space:\s*nowrap;/,
    );
  });

  it("styles syntax tokens through the shared opt-in viewer class, not only Cockpit Diff", () => {
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-keyword");
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-string");
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-comment");
    expect(css).not.toContain(".task-cockpit-diff-pane .syntax-token-keyword");
  });
});
