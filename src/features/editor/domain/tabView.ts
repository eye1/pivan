import type {
  MarkdownMode,
  OpenTab,
  RecentFilePosition,
  TabEditorViewState,
} from "../../../shared/editorTabs";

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

type ScrollOffset = Pick<TabEditorViewState, "scrollTop" | "scrollLeft">;
type PreviewScroll = Pick<
  TabEditorViewState,
  "markdownPreviewScrollTop" | "markdownPreviewScrollLeft"
>;

function mergePreviewOffset(previous: number, captured: number | undefined, live: boolean): number {
  if (captured === undefined || (captured === 0 && previous > 0 && !live)) return previous;
  return captured;
}

export function mergePreviewScroll(
  previous: PreviewScroll | null,
  preview: ScrollOffset | null,
  liveScroll: ScrollOffset | null,
): PreviewScroll {
  const captured = liveScroll ?? preview;
  return {
    markdownPreviewScrollTop: mergePreviewOffset(
      previous?.markdownPreviewScrollTop ?? 0,
      captured?.scrollTop,
      liveScroll !== null,
    ),
    markdownPreviewScrollLeft: mergePreviewOffset(
      previous?.markdownPreviewScrollLeft ?? 0,
      captured?.scrollLeft,
      liveScroll !== null,
    ),
  };
}

export function recentFilePosition(
  scrollTop: number,
  position: TabEditorViewState["position"],
): RecentFilePosition {
  return {
    scrollTop: Math.max(0, scrollTop),
    cursorLine: position?.lineNumber ?? 1,
    cursorColumn: position?.column ?? 1,
  };
}

export function snapshotRecentPosition(
  tab: Pick<OpenTab, "kind" | "path" | "isMarkdown">,
  mode: MarkdownMode,
  view: TabEditorViewState,
): { path: string; position: RecentFilePosition } | undefined {
  if (tab.kind !== "project-file" && tab.kind !== "task-artifact") return undefined;
  const scrollTop =
    tab.isMarkdown && mode === "preview" ? view.markdownPreviewScrollTop : view.scrollTop;
  return { path: tab.path, position: recentFilePosition(scrollTop, view.position) };
}

export function emptyEditorViewState(): TabEditorViewState {
  return {
    position: null,
    selection: null,
    scrollTop: 0,
    scrollLeft: 0,
    markdownPreviewScrollTop: 0,
    markdownPreviewScrollLeft: 0,
    monacoViewState: null,
  };
}

export function initialViewFromRecent(
  position: RecentFilePosition | null,
): TabEditorViewState | null {
  if (!position) return null;
  return {
    ...emptyEditorViewState(),
    position: { lineNumber: position.cursorLine, column: position.cursorColumn },
    scrollTop: position.scrollTop,
    markdownPreviewScrollTop: position.scrollTop,
  };
}
