import { type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { clamp } from "../lib/format";
import { withGlobalDrag } from "../shared/ui/globalDrag";

// usePanelResize — drag-resize panel logic extracted from App.tsx
//
// Accepts sidebar-width state/setter from upstream so the persisted value survives
// restarts. Returns the drag-start handler wired to the workspace layout ref.

export function usePanelResize(
  workspaceLayoutRef: RefObject<HTMLElement | null>,
  sidebarWidth: number,
  setSidebarWidth: (value: number) => void,
) {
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

  return { startSidebarResize };
}
