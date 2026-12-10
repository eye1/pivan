import type { MarkdownMode, OpenTab } from "../../../shared/editorTabs";

const DEFAULT_MARKDOWN_MODE: MarkdownMode = "preview";

export function canChooseMarkdownSource(tab: Pick<OpenTab, "kind" | "isReadOnly">): boolean {
  return !tab.isReadOnly || tab.kind === "built-in";
}

export function showsContentRefresh(
  tab: Pick<OpenTab, "kind" | "isMarkdown" | "isImage"> | null,
): boolean {
  return Boolean(
    (tab?.isMarkdown || tab?.isImage) && tab.kind !== "live-cockpit" && tab.kind !== "built-in",
  );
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
