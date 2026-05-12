// ---------------------------------------------------------------------------
// editorAreaInvariants — fitness-function tests pinning EditorArea + CSS
// architectural rules. Post-T069: TabEditorPane extracted, but multi-tab
// in-memory rendering preserved (each tab lives until closed, editors persist).
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const repoRoot = path.resolve(__dirname, "../..");
const editorAreaSource = fs.readFileSync(
  path.join(repoRoot, "src/surfaces/EditorArea.tsx"),
  "utf8",
);
const tabEditorPaneSource = fs.readFileSync(
  path.join(repoRoot, "src/surfaces/TabEditorPane.tsx"),
  "utf8",
);
const appCssSource = fs.readFileSync(path.join(repoRoot, "src/App.css"), "utf8");
const appTsxSource = fs.readFileSync(path.join(repoRoot, "src/App.tsx"), "utf8");

// ---------------------------------------------------------------------------
// T069: TabEditorPane extraction
// ---------------------------------------------------------------------------

describe("TabEditorPane extraction (T069)", () => {
  it("TabEditorPane owns localContent, isWhatsLeftExpanded, autosave, scroll-sync, dictation", () => {
    expect(tabEditorPaneSource).toContain("localContent");
    expect(tabEditorPaneSource).toContain("useState(tab.content");
    expect(tabEditorPaneSource).toContain("isWhatsLeftExpanded");
    expect(tabEditorPaneSource).toContain("saveTabContent");
    expect(tabEditorPaneSource).toContain("autosaveTimerRef");
    expect(tabEditorPaneSource).toContain("editor.onDidScrollChange");
    expect(tabEditorPaneSource).toContain("registerMonacoInjector");
  });

  it("TabEditorPane has no eslint-disable comments", () => {
    expect(tabEditorPaneSource).not.toContain("eslint-disable");
  });

  it("EditorArea renders TabEditorPane keyed by tab.id for multi-tab persistence", () => {
    expect(editorAreaSource).toContain("<TabEditorPane key={tab.id}");
  });

  it("EditorArea uses orderedTabs.map for content rendering (all tabs live in DOM)", () => {
    expect(editorAreaSource).toContain("orderedTabs.map((tab) =>");
  });

  it("each tab derives its own markdown mode via resolveTabMarkdownMode", () => {
    expect(editorAreaSource).toContain("resolveTabMarkdownMode(tab, markdownModes)");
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
// Tabs-in-memory CSS strategy (Monaco container must never go 0×0)
// ---------------------------------------------------------------------------

describe("tabs-in-memory hide strategy", () => {
  it("uses tab-panel-inner with is-active / is-inactive classes", () => {
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{/);
    expect(appCssSource).toMatch(/\.tab-panel-inner\.is-inactive\s*\{/);
    expect(appCssSource).toMatch(/\.tab-panel-inner\.is-active\s*\{/);
  });

  it(".tab-panel-inner uses absolute positioning so all tabs share the surface at full size", () => {
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{[^}]*position:\s*absolute/);
    expect(appCssSource).toMatch(/\.tab-panel-inner\s*\{[^}]*inset:\s*0/);
  });

  it(".tab-panel-inner.is-inactive hides via opacity + visibility + pointer-events (NOT display:none)", () => {
    const inactiveBlockMatch = appCssSource.match(/\.tab-panel-inner\.is-inactive\s*\{[^}]*\}/);
    expect(inactiveBlockMatch).not.toBeNull();
    const block = inactiveBlockMatch![0];
    expect(block).toMatch(/opacity:\s*0/);
    expect(block).toMatch(/visibility:\s*hidden/);
    expect(block).toMatch(/pointer-events:\s*none/);
    expect(block).not.toMatch(/display:\s*none/);
  });

  it(".editor-surface is position:relative so absolutely-positioned tab panels anchor correctly", () => {
    expect(appCssSource).toMatch(/\.editor-surface\s*\{[^}]*position:\s*relative/);
  });
});
