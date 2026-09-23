import type { MarkdownMode, OpenTab } from "../../../shared/editorTabs";

// ── markdownTabRender — per-tab markdown rendering rules ──

const DEFAULT_MARKDOWN_MODE: MarkdownMode = "preview";

export function resolveTabMarkdownMode(
  tab: Pick<OpenTab, "id"> & Partial<Pick<OpenTab, "path">>,
  modes: Record<string, MarkdownMode>,
  modesByPath: Record<string, MarkdownMode> = {},
): MarkdownMode {
  return modes[tab.id] ?? (tab.path ? modesByPath[tab.path] : undefined) ?? DEFAULT_MARKDOWN_MODE;
}

export function shouldRenderMarkdownEditorPane(mode: MarkdownMode): boolean {
  return mode !== "preview";
}

export function shouldRenderMarkdownPreviewPane(mode: MarkdownMode): boolean {
  return mode !== "source";
}
