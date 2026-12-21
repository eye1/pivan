import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { withStyles } from "./fixtures/cssFixture";

const repoRoot = path.resolve(__dirname, "../..");
const editorAreaSource = fs.readFileSync(
  path.join(repoRoot, "src/surfaces/EditorArea.tsx"),
  "utf8",
);
const tabEditorPaneSource = fs.readFileSync(
  path.join(repoRoot, "src/features/editor/ui/TabEditorPane.tsx"),
  "utf8",
);

describe("TabEditorPane extraction (T0069)", () => {
  it("TabEditorPane owns localContent and autosave", () => {
    expect(tabEditorPaneSource).toContain("scheduleAutosave");
    expect(tabEditorPaneSource).toContain("saveTabContent");
    expect(tabEditorPaneSource).toContain("autosaveTimerRef");
  });

  it("TabEditorPane has no eslint-disable comments", () => {
    expect(tabEditorPaneSource).not.toContain("eslint-disable");
  });

  it("EditorArea renders a single active TabEditorPane with captured view state", () => {
    expect(editorAreaSource).toContain("<TabEditorPane");
    expect(editorAreaSource).toContain("viewState={activeTabEditorViewState}");
  });
});

describe("markdown pane rendering (in TabEditorPane)", () => {
  it("scrollBeyondLastLine is disabled on the markdown editor", () => {
    expect(tabEditorPaneSource).toContain("scrollBeyondLastLine: false");
  });

  it("uses centralized pane-render helpers from markdownTabRender", () => {
    expect(tabEditorPaneSource).toContain("shouldRenderMarkdownEditorPane(markdownMode)");
    expect(tabEditorPaneSource).toContain("shouldRenderMarkdownPreviewPane(markdownMode)");
  });

  it("MarkdownPreviewPane always receives scrollRef (own ref per instance)", () => {
    expect(tabEditorPaneSource).toMatch(/scrollRef=\{markdownPreviewRef\}/);
  });

  it("preserves preview scroll restore per tab via view-state fields", () => {
    expect(tabEditorPaneSource).toContain("markdownPreviewScrollTop");
    expect(tabEditorPaneSource).toContain("markdownPreviewScrollLeft");
  });
});

describe("active-only tab panel strategy", () => {
  it("anchors the active panel to the edges of its editor surface", () => {
    withStyles(
      "60-editor-markdown.css",
      '<div class="editor-surface"><div class="tab-panel-inner is-active"></div></div>',
      (fixture) => {
        const surface = fixture.firstElementChild!;
        const panel = getComputedStyle(surface.firstElementChild!);
        expect(getComputedStyle(surface).position).toBe("relative");
        expect(panel.position).toBe("absolute");
        expect(panel.inset).toBe("0px");
      },
    );
  });
});
