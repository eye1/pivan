// Shared drag-resize utility — extracted from hook-level duplication
// (usePanelResize.ts) and component-level duplication (TaskCockpitPane.tsx).
//
// Sets a global cursor style + body user-select lock, registers mousemove/mouseup
// listeners on window, and restores styles on mouseup. Callers provide the cursor
// style and an onMove handler; an optional onEnd fires on mouseup.
//
// See epic.md "Known minor debt" items #1 — T071 Phase 1.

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
