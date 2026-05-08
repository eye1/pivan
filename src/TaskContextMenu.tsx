import { useEffect, useRef } from "react";

// ---------------------------------------------------------------------------
// TaskContextMenu — right-click context menu for task entries
// ---------------------------------------------------------------------------

export function TaskContextMenu({
  x,
  y,
  command,
  onCopy,
  onClose,
}: {
  x: number;
  y: number;
  command: string;
  onCopy: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="task-context-menu"
      style={{ position: "fixed", top: y, left: x }}
    >
      <button
        className="task-context-menu-item"
        onClick={() => { onCopy(); onClose(); }}
      >
        Copy <span className="task-context-menu-cmd">{command}</span>
      </button>
    </div>
  );
}
