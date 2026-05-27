import type { MarkdownMode, OpenTab } from "../types";

// ── dragResize — shared drag-resize utility ──

export function withGlobalDrag(
  cursor: string,
  onMove: (event: MouseEvent) => void,
  onEnd?: () => void,
) {
  const previousCursor = document.body.style.cursor;
  const previousUserSelect = document.body.style.userSelect;
  document.body.style.cursor = cursor;
  document.body.style.userSelect = "none";
  const onMouseMove = (event: MouseEvent) => onMove(event);
  const onMouseUp = () => {
    document.body.style.cursor = previousCursor;
    document.body.style.userSelect = previousUserSelect;
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    onEnd?.();
  };
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
}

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

export function isMarkdownSplitMode(mode: MarkdownMode): boolean {
  return mode === "split";
}
