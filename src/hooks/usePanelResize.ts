import { type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { clamp } from "../parsers";

// ---------------------------------------------------------------------------
// usePanelResize — drag-resize panel logic extracted from App.tsx
//
// Accepts sidebar-width and terminal-height state/setters from upstream
// (usually useUiPreferences) so the persisted values survive restarts.
// Returns drag-start handlers wired to the workspace layout ref.
// ---------------------------------------------------------------------------

export function usePanelResize(
  workspaceLayoutRef: RefObject<HTMLElement | null>,
  sidebarWidth: number,
  setSidebarWidth: (value: number) => void,
  terminalHeight: number,
  setTerminalHeight: (value: number) => void,
) {
  function withGlobalDrag(cursor: string, handleMove: (event: MouseEvent) => void, handleEnd?: () => void) {
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = "none";
    const onMouseMove = (event: MouseEvent) => handleMove(event);
    const onMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      handleEnd?.();
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function startSidebarResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.max(280, Math.min(520, layoutRect.width - 360));
    withGlobalDrag("col-resize", (moveEvent) => {
      setSidebarWidth(clamp(startWidth + (moveEvent.clientX - startX), 240, maxWidth));
    });
  }

  function startTerminalResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startY = event.clientY;
    const startHeight = terminalHeight;
    const maxHeight = Math.max(220, Math.min(layoutRect.height - 220, Math.floor(layoutRect.height * 0.7)));
    withGlobalDrag("row-resize", (moveEvent) => {
      setTerminalHeight(clamp(startHeight - (moveEvent.clientY - startY), 180, maxHeight));
    });
  }

  return {
    startSidebarResize,
    startTerminalResize,
  };
}
