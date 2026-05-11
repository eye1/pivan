// Per-tab rendering rules: each tab's markdown mode drives its own pane visibility,
// not the active tab's mode (which caused scroll-restore loss in T042-v2).

import type { MarkdownMode, OpenTab } from "../types";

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
