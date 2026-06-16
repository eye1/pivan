// ---------------------------------------------------------------------------
// editorAreaInvariants — fitness-function tests pinning EditorArea + CSS
// architectural rules. Post-T118: TabEditorPane remains extracted, but only the
// active heavyweight editor/diff body mounts; inactive tabs live as metadata.
// ---------------------------------------------------------------------------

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
  path.join(repoRoot, "src/surfaces/TabEditorPane.tsx"),
  "utf8",
);
const appCssSource = readAppCssWithImports();
const appTsxSource = fs.readFileSync(path.join(repoRoot, "src/App.tsx"), "utf8");

// ---------------------------------------------------------------------------
// T069: TabEditorPane extraction
// ---------------------------------------------------------------------------

describe("TabEditorPane extraction (T069)", () => {
  it("TabEditorPane owns localContent, isWhatsLeftExpanded, autosave, scroll-sync, dictation", () => {
    expect(tabEditorPaneSource).toContain("scheduleAutosave");
    expect(tabEditorPaneSource).toContain("isWhatsLeftExpanded");
    expect(tabEditorPaneSource).toContain("saveTabContent");
    expect(tabEditorPaneSource).toContain("autosaveTimerRef");
    expect(tabEditorPaneSource).toContain("editor.onDidScrollChange");
    expect(tabEditorPaneSource).toContain("registerMonacoInjector");
  });

  it("TabEditorPane has no eslint-disable comments", () => {
    expect(tabEditorPaneSource).not.toContain("eslint-disable");
  });

  it("EditorArea renders a single active TabEditorPane with captured view state", () => {
    expect(editorAreaSource).toContain("<TabEditorPane");
    expect(editorAreaSource).toContain("viewState={activeTabEditorViewState}");
  });

  it("EditorArea does not map every open tab into mounted content panels", () => {
    expect(editorAreaSource).not.toContain("orderedTabs.map((tab) =>");
    expect(editorAreaSource).not.toContain("allVisibleTabs.map((tab) =>");
  });

  it("the active tab derives its markdown mode from tab id with path fallback", () => {
    expect(editorAreaSource).toContain(
      "resolveTabMarkdownMode(activeTab, markdownModes, markdownModesByPath)",
    );
  });

  it("EditorArea reads markdownModes from Redux store", () => {
    expect(editorAreaSource).toContain("s.tabs.markdownModeByTabId");
  });

  it("App.tsx no longer passes markdownModes to EditorArea as a prop", () => {
    expect(appTsxSource).not.toContain("markdownModes={markdownModes}");
  });
});

// ---------------------------------------------------------------------------
// Markdown split-view scroll-sync (in TabEditorPane post-T069)
// ---------------------------------------------------------------------------

describe("markdown split-view scroll-sync (in TabEditorPane)", () => {
  it("editor.onDidScrollChange drives the preview scrollTop via a ratio", () => {
    expect(tabEditorPaneSource).toContain("editor.onDidScrollChange");
    expect(tabEditorPaneSource).toMatch(/markdownPreviewRef\.current/);
    expect(tabEditorPaneSource).toMatch(/previewEl\.scrollTop\s*=/);
  });

  it("scrollBeyondLastLine is disabled on the markdown editor", () => {
    expect(tabEditorPaneSource).toContain("scrollBeyondLastLine: false");
  });

  it("uses centralized pane-render helpers from markdownTabRender", () => {
    expect(tabEditorPaneSource).toContain("shouldRenderMarkdownEditorPane(markdownMode)");
    expect(tabEditorPaneSource).toContain("shouldRenderMarkdownPreviewPane(markdownMode)");
    expect(tabEditorPaneSource).toContain("isMarkdownSplitMode(markdownMode)");
  });

  it("MarkdownPreviewPane always receives scrollRef (own ref per instance)", () => {
    expect(tabEditorPaneSource).toMatch(/scrollRef=\{markdownPreviewRef\}/);
  });
});

// ---------------------------------------------------------------------------
// Active-only heavy surface strategy (inactive tabs release DOM/resources)
// ---------------------------------------------------------------------------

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
