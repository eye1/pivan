import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownPreviewPane } from "../features/editor/ui/MarkdownPreviewPane";
import { makeTaskArtifactTab } from "./factories/index";
import { readAppCssWithImports } from "./test-utils";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({
    readWorkspaceAssetDataUrl: async () => "data:image/png;base64,abc",
  });
});
vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: workspace.mocks.readWorkspaceAssetDataUrl,
}));
beforeEach(() => workspace.reset());

function preview(content: string, file = "checklist.md") {
  const tab = makeTaskArtifactTab({ path: `/ws/epics/E0007/T0001/${file}`, content });
  const result = render(<MarkdownPreviewPane tab={tab} onOpenMarkdownLink={vi.fn()} />);
  return { ...result, tab };
}

describe("MarkdownPreviewPane", () => {
  it("renders structured checklist with adjacent phases and outputs", () => {
    const { container } = preview(
      "## What's left\nHidden summary\n## Phases\n### Phase 1 — Work\n- [ ] Visible step\n## Outputs\n- [x] Visible file",
    );
    expect(container.querySelector(".checklist-structured-preview")).toBeTruthy();
    expect(screen.getByText("Visible step")).toBeTruthy();
    expect(screen.getByText("Visible file")).toBeTruthy();
    expect(container.textContent).not.toMatch(/What's left|Hidden summary/);
  });
  it.each(["What's left", "👉 What's left", "Whats left", "✅ WHATS LEFT — historical"])(
    "never falls back to raw legacy-only content: %s",
    (heading) => {
      const content = `## ${heading}\n### Nested heading\n- [x] Hidden summary\nHidden prose`;
      const { container, tab } = preview(content);
      expect(container.querySelector(".checklist-structured-preview")).toBeTruthy();
      expect(container.textContent).toBe("");
      expect(tab.content).toBe(content);
    },
  );
  it("hides an empty legacy section without an empty panel", () => {
    const { container } = preview("## 👉 What's left\n");
    expect(container.querySelector(".checklist-panel")).toBeNull();
    expect(container.textContent).toBe("");
  });
  it("renders section-free new checklists", () => {
    const { container } = preview(
      "## Goal\nSupported goal\n## Phases\n### Phase 1 — Work\n- [ ] Supported work",
    );
    expect(screen.getByText("Supported work")).toBeTruthy();
    expect(screen.getByText("Supported goal")).toBeTruthy();
    expect(container.querySelector(".checklist-collapse-toggle")).toBeNull();
  });
  it("renders structured trace", () => {
    const { container } = preview(
      "# Trace\n### 2026-10-05 12:00 — Discovery\nRecorded outcome.",
      "trace.md",
    );
    expect(container.querySelector(".trace-structured-preview")).toBeTruthy();
    expect(screen.getByText("Recorded outcome.")).toBeTruthy();
  });
  it("does not censor unrelated markdown", () => {
    const { container } = preview("## What's left\nUnrelated content", "plan.md");
    expect(screen.getByText("What's left")).toBeTruthy();
    expect(screen.getByText("Unrelated content")).toBeTruthy();
    expect(
      container.querySelector(".markdown-preview")?.classList.contains("pi-entry-markdown"),
    ).toBe(false);
  });
  it("falls back to plain markdown when checklist has no structured surface", () => {
    const { container } = preview("Plain content mentioning What's left.");
    expect(screen.getByText("Plain content mentioning What's left.")).toBeTruthy();
    expect(container.querySelector(".checklist-structured-preview")).toBeNull();
  });
  it("keeps fenced headings as examples, not exclusions", () => {
    const { container } = preview(
      "## Goal\n```markdown\n## What's left\nExample text\n```\n## Phases\n- [ ] Work",
    );
    expect(container.textContent).toContain("## What's left");
    expect(container.textContent).toContain("Example text");
  });
  it("keeps Markdown preview and Monaco themes black and compact", () => {
    const css = readAppCssWithImports();
    expect(css).toMatch(/\.markdown-preview\s*\{[^}]*background:\s*#090a0c;/s);
    expect(css).toMatch(/\.markdown-preview\s*\{[^}]*line-height:\s*1\.38;/s);
    expect(css).toMatch(/\.markdown-preview p,[\s\S]*margin-bottom:\s*0\.65em;/);
    expect(css).toMatch(/\.editor-pane\s*\{[^}]*background:\s*#090a0c;/s);
    expect(css).toContain(".monaco-editor-background");
    expect(css).toContain("background-color: #090a0c !important");
  });
  it("keeps Pi markdown scoped to Pi surfaces", () => {
    const css = readAppCssWithImports();
    expect(css).toMatch(/\.pi-entry-markdown\s*\{[^}]*line-height:\s*1\.2;/s);
    expect(css).not.toMatch(/\.markdown-preview\.pi-entry-markdown\s*\{/);
  });
});
