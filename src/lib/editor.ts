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

/** @public default markdown mode, used internally */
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

// ── terminalKeyEncoding — encode modified Enter keys for PTY ──

export function encodeModifiedEnterSequence(
  event: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">,
): string | null {
  const isEnter = event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter";
  if (!isEnter) return null;
  const modifiers =
    (event.shiftKey ? 1 : 0) |
    (event.altKey ? 2 : 0) |
    (event.ctrlKey ? 4 : 0) |
    (event.metaKey ? 8 : 0);
  if (modifiers === 0) return null;
  return `\u001b[13;${modifiers + 1}u`;
}
