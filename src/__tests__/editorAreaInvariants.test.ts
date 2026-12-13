import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { readAppCssWithImports } from "./test-utils";

const repoRoot = path.resolve(__dirname, "../..");
const editorAreaSource = fs.readFileSync(
  path.join(repoRoot, "src/surfaces/EditorArea.tsx"),
  "utf8",
);
const tabEditorPaneSource = fs.readFileSync(
  path.join(repoRoot, "src/features/editor/ui/TabEditorPane.tsx"),
  "utf8",
);
const appCssSource = readAppCssWithImports();

describe("TabEditorPane extraction (T0069)", () => {
  it("TabEditorPane owns localContent and autosave, without retired summary state", () => {
    expect(tabEditorPaneSource).toContain("scheduleAutosave");
    expect(tabEditorPaneSource).not.toContain("isWhatsLeftExpanded");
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
  it("uses one active tab-panel-inner class and no inactive-retention class", () => {
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{/);
    expect(appCssSource).not.toMatch(/\.tab-panel-inner\.is-inactive\s*\{/);
    expect(appCssSource).toMatch(/\.tab-panel-inner\.is-active\s*\{/);
  });

  it(".tab-panel-inner uses absolute positioning so the active panel fills the surface", () => {
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{[^}]*position:\s*absolute/);
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{[^}]*inset:\s*0/);
  });

  it(".editor-surface is position:relative so the active tab panel anchors correctly", () => {
    expect(appCssSource).toMatch(/\.editor-surface\s*\{[^}]*position:\s*relative/);
  });
});
