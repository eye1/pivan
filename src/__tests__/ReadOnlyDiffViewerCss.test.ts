import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("ReadOnlyDiffViewer syntax CSS", () => {
  const css = readFileSync(resolve(__dirname, "../styles/90-pi-panel.css"), "utf-8");

  it("styles syntax tokens through the shared opt-in viewer class, not only Cockpit Diff", () => {
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-keyword");
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-string");
    expect(css).toContain(".read-only-diff-viewer--syntax-highlighted .syntax-token-comment");
    expect(css).not.toContain(".task-cockpit-diff-pane .syntax-token-keyword");
  });
});
