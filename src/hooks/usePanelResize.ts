import { type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { clamp } from "../lib/format";
import { withGlobalDrag } from "../shared/ui/globalDrag";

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
