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
