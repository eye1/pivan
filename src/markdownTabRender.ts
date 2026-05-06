// ---------------------------------------------------------------------------
// markdownTabRender — pure decision helpers for rendering markdown tab panes
//
// These exist to lock down the per-tab rendering rules that, when violated,
// caused the T042-v2 scroll-restore bug:
//
//   In EditorArea's orderedTabs.map(), a SHARED `markdownMode` (the active
//   tab's mode) was used for EVERY tab's conditional render. Switching to a
//   tab in "preview" mode flipped `markdownMode !== "preview"` from true to
//   false GLOBALLY, removing the Editor element from EVERY markdown tab in
//   the DOM. When switching back, every Editor remounted fresh — Monaco
//   instances were recreated, view state was lost, scroll jumped to the top.
//
//   Plain code tabs always rendered through the non-markdown branch (stable
//   JSX), so they never lost scroll. That asymmetry is what eventually cracked
//   the bug.
//
// Rules these helpers encode:
//   1. Each tab's render is driven by ITS OWN mode, looked up by tab id.
//   2. The mode → which-panes mapping is centralized so future refactors
//      can't quietly diverge between source/preview/split branches.
//   3. The default mode for a tab without an entry in the modes map is
//      "preview" — same default as useTabs.ts.
// ---------------------------------------------------------------------------

import type { MarkdownMode, OpenTab } from "./types";

export const DEFAULT_MARKDOWN_MODE: MarkdownMode = "preview";

export function resolveTabMarkdownMode(
  tab: Pick<OpenTab, "id">,
  modes: Record<string, MarkdownMode>,
): MarkdownMode {
  return modes[tab.id] ?? DEFAULT_MARKDOWN_MODE;
}

export function shouldRenderMarkdownEditorPane(mode: MarkdownMode): boolean {
  return mode !== "preview";
}

export function shouldRenderMarkdownPreviewPane(mode: MarkdownMode): boolean {
  return mode !== "source";
}

export function isMarkdownSplitMode(mode: MarkdownMode): boolean {
  return mode === "split";
}
