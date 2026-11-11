import type { MarkdownMode, OpenTab } from "../../../shared/editorTabs";

// ── markdownTabRender — per-tab markdown rendering rules ──

const DEFAULT_MARKDOWN_MODE: MarkdownMode = "preview";

/** Immutable built-ins permit source inspection, never editing. */
export function canChooseMarkdownSource(tab: Pick<OpenTab, "kind" | "isReadOnly">): boolean {
  return !tab.isReadOnly || tab.kind === "built-in";
}

export function showsMarkdownRefresh(tab: Pick<OpenTab, "kind" | "isMarkdown"> | null): boolean {
  return Boolean(tab?.isMarkdown && tab.kind !== "live-cockpit" && tab.kind !== "built-in");
}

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
