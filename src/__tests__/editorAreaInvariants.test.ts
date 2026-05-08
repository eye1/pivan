// ---------------------------------------------------------------------------
// editorAreaInvariants — fitness-function tests pinning the EditorArea + CSS
// architectural rules that, when violated, caused the T042-v2 scroll-restore
// bug. These tests read source files as text and assert structural patterns.
//
// They are deliberately string-based (no DOM rendering) because the bug class
// is "wrong variable used in JSX" or "wrong CSS strategy applied to inactive
// tabs" — pure-logic unit tests miss these. Source-invariant tests act as
// guard rails for the architecture itself.
//
// If a future refactor breaks one of these, the failing test name should make
// it obvious WHICH invariant was broken and why it matters.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const repoRoot = path.resolve(__dirname, "../..");
const editorAreaSource = fs.readFileSync(path.join(repoRoot, "src/EditorArea.tsx"), "utf8");
const appCssSource = fs.readFileSync(path.join(repoRoot, "src/App.css"), "utf8");
const useTabsSource = fs.readFileSync(path.join(repoRoot, "src/hooks/useTabs.ts"), "utf8");
const appTsxSource = fs.readFileSync(path.join(repoRoot, "src/App.tsx"), "utf8");

// Locate the `orderedTabs.map((tab) => {` block body so we can assert about
// the per-tab render code specifically (not the header controls).
function extractOrderedTabsMapBody(): string {
  const start = editorAreaSource.indexOf("orderedTabs.map((tab) => {");
  if (start === -1) {
    throw new Error("orderedTabs.map((tab) => { ... }) block not found in EditorArea.tsx");
  }
  // Walk braces from the opening `{` of the map callback to its matching close.
  const openBrace = editorAreaSource.indexOf("{", start);
  let depth = 0;
  for (let i = openBrace; i < editorAreaSource.length; i++) {
    const c = editorAreaSource[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return editorAreaSource.slice(openBrace, i + 1);
    }
  }
  throw new Error("Unbalanced braces while extracting orderedTabs.map body");
}

// ---------------------------------------------------------------------------
// Per-tab markdownMode in render loop (the actual T042-v2 root cause)
// ---------------------------------------------------------------------------

describe("EditorArea per-tab markdown mode (T042-v2 regression guard)", () => {
  const mapBody = extractOrderedTabsMapBody();

  it("each tab in the render loop derives its OWN markdown mode via resolveTabMarkdownMode", () => {
    // The bug was: render loop used the active tab's shared `markdownMode` for
    // EVERY tab's conditional render. Switching to a tab in preview mode
    // unmounted every Editor in the DOM globally → Monaco view state lost.
    expect(mapBody).toContain("resolveTabMarkdownMode(tab, markdownModes)");
  });

  it("conditionals in the render loop use tabMarkdownMode helpers, never the global markdownMode prop", () => {
    // Forbidden patterns: any direct usage of bare `markdownMode` (the active-tab
    // global) inside a per-tab conditional. Allowed: tabMarkdownMode and the
    // pane-decision helpers.
    expect(mapBody).not.toMatch(/\bmarkdownMode\s*!==\s*"preview"/);
    expect(mapBody).not.toMatch(/\bmarkdownMode\s*!==\s*"source"/);
    expect(mapBody).not.toMatch(/\bmarkdownMode\s*===\s*"split"/);
  });

  it("uses the centralized pane-render helpers (shouldRenderMarkdownEditorPane / PreviewPane / isMarkdownSplitMode)", () => {
    expect(mapBody).toContain("shouldRenderMarkdownEditorPane(tabMarkdownMode)");
    expect(mapBody).toContain("shouldRenderMarkdownPreviewPane(tabMarkdownMode)");
    expect(mapBody).toContain("isMarkdownSplitMode(tabMarkdownMode)");
  });

  it("EditorArea accepts markdownModes (Record<string, MarkdownMode>) as a prop", () => {
    // Without this prop threading, per-tab mode resolution can't work.
    expect(editorAreaSource).toMatch(/markdownModes\s*:\s*Record<string,\s*MarkdownMode>/);
    expect(editorAreaSource).toContain("markdownModes,");
  });

  it("App.tsx threads markdownModes through to EditorArea", () => {
    expect(appTsxSource).toContain("markdownModes={markdownModes}");
    expect(appTsxSource).toMatch(/markdownModes,\s*$/m);
  });

  it("useTabs.ts exposes markdownModes (the per-tab mode record) alongside markdownMode", () => {
    expect(useTabsSource).toMatch(/markdownModes,\s*$/m);
    // Extracted to useMarkdownModes.ts in T047 v2 — verify the sub-hook owns the state
    const markdownModesSource = fs.readFileSync(
      path.resolve(__dirname, "../hooks/useMarkdownModes.ts"),
      "utf-8",
    );
    expect(markdownModesSource).toMatch(/const \[markdownModes,\s*setMarkdownModes\]/);
  });
});

// ---------------------------------------------------------------------------
// Tabs-in-memory CSS strategy (Monaco container must never go 0×0)
// ---------------------------------------------------------------------------

describe("tabs-in-memory hide strategy (T042-v2 regression guard)", () => {
  it("inactive tab panels use the is-inactive CSS class, not display:none inline style", () => {
    // display:none makes the Monaco container 0×0, which causes
    // @monaco-editor/react to dispose the underlying Monaco editor instance.
    // When the tab becomes visible again, Monaco is recreated from scratch
    // with no scroll/cursor state. Inactive tabs MUST stay laid out at full
    // size; visibility is handled with opacity/visibility/pointer-events.
    expect(editorAreaSource).toContain("is-inactive");
    expect(editorAreaSource).toContain("is-active");

    // Forbidden: inline display:none style applied conditionally to tab panels.
    // (Spaces inside the regex tolerate formatting variations.)
    expect(editorAreaSource).not.toMatch(/style=\{[^}]*display:\s*"none"[^}]*\}/);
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
    // CRITICAL: must NOT use display:none — would dispose Monaco instances.
    expect(block).not.toMatch(/display:\s*none/);
  });

  it(".editor-surface is position:relative so absolutely-positioned tab panels anchor correctly", () => {
    expect(appCssSource).toMatch(/\.editor-surface\s*\{[^}]*position:\s*relative/);
  });
});

// ---------------------------------------------------------------------------
// Monaco view-state save/restore mechanism
// ---------------------------------------------------------------------------

describe("Monaco view-state save/restore (T042-v2 regression guard)", () => {
  it("uses useLayoutEffect (not useEffect) so cleanup runs synchronously before paint", () => {
    // useLayoutEffect cleanup runs after DOM mutations but BEFORE the browser
    // paints and BEFORE Monaco's ResizeObserver fires on the newly visible
    // editor. This timing is required to capture the leaving tab's view state
    // before Monaco can reset it.
    expect(editorAreaSource).toMatch(/useLayoutEffect\(\(\)\s*=>\s*\{/);
  });

  it("calls editor.saveViewState() in cleanup and editor.restoreViewState() in effect body", () => {
    // saveViewState/restoreViewState is the official VS Code API for preserving
    // scroll + cursor + folding + selection across tab show/hide cycles.
    // Direct getScrollTop/setScrollTop is insufficient — it loses cursor and
    // folding state, and is fragile when Monaco re-layouts.
    expect(editorAreaSource).toContain("saveViewState()");
    expect(editorAreaSource).toContain("restoreViewState(");
  });

  it("registers Monaco editor instances per tab id in monacoEditorsRef on mount", () => {
    // Without this map, the save/restore effect can't look up the editor for
    // the tab whose view state is being captured/restored.
    expect(editorAreaSource).toMatch(/monacoEditorsRef\.current\.set\(tab\.id,\s*editor\)/);
  });

  it("save runs in the effect cleanup (capturing the OUTGOING tab's id in closure)", () => {
    // The cleanup must reference tabIdAtRun (the captured activeTabId from when
    // the effect ran) — NOT the current activeTabId at cleanup time, which
    // would already be the new tab.
    expect(editorAreaSource).toMatch(/const tabIdAtRun = activeTabId/);
    expect(editorAreaSource).toMatch(/monacoViewStatesRef\.current\.set\(tabIdAtRun,\s*state\)/);
  });

  it("scrollBeyondLastLine is disabled on the markdown editor (so split-view scroll-sync ratio matches actual content)", () => {
    // With the default true, Monaco lets the last line scroll to the top of
    // the viewport, inflating scrollHeight. The split-view scroll-sync ratio
    // (scrollTop / (scrollHeight - layoutHeight)) becomes wrong near the end.
    expect(editorAreaSource).toContain("scrollBeyondLastLine: false");
  });
});

// ---------------------------------------------------------------------------
// Markdown split-view scroll-sync wiring
// ---------------------------------------------------------------------------

describe("markdown split-view scroll-sync (T042-v1 regression guard)", () => {
  it("editor.onDidScrollChange drives the preview scrollTop via a ratio", () => {
    expect(editorAreaSource).toContain("editor.onDidScrollChange");
    expect(editorAreaSource).toMatch(/markdownPreviewRef\.current/);
    expect(editorAreaSource).toMatch(/previewEl\.scrollTop\s*=/);
  });

  it("scroll-sync only fires when this tab is the active tab (no cross-tab pollution)", () => {
    // activeTabIdRef guards the listener so only the visible editor drives
    // the visible preview. Without this, a hidden tab's Monaco firing scroll
    // events during layout/dispose would scroll the wrong preview.
    expect(editorAreaSource).toMatch(/if\s*\(activeTabIdRef\.current\s*!==\s*tab\.id\)\s*return/);
  });

  it("MarkdownPreviewPane receives scrollRef only when its tab is active", () => {
    // Inactive tabs pass undefined so the single shared ref always points to
    // the visible tab's preview div. Without this, the ref would be clobbered
    // by whichever preview mounted last.
    expect(editorAreaSource).toMatch(/scrollRef=\{isActive\s*\?\s*markdownPreviewRef\s*:\s*undefined\}/);
  });
});
