import { useEffect, useId, useRef, useState } from "react";

export function TaskCockpitBrief({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="task-cockpit-brief" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="task-cockpit-brief-text"
        aria-label="Task brief"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="task-cockpit-brief-clamp">{text}</span>
      </button>
      {open ? (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Full task brief"
          className="task-cockpit-brief-popover"
        >
          {text}
        </div>
      ) : null}
    </div>
  );
}
