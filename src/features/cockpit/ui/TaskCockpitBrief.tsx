import { useEffect, useId, useRef, useState } from "react";

export function TaskCockpitBrief({
  text,
  nowLine = null,
  label = "Task brief",
}: {
  text: string | null;
  nowLine?: string | null;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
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
    <span className="task-cockpit-brief" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="task-cockpit-brief-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="4.8" r="0.9" fill="currentColor" />
          <path d="M8 7.2v4.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <span
          id={popoverId}
          role="dialog"
          aria-label={label}
          className="task-cockpit-brief-popover"
        >
          {text ? <span className="task-cockpit-brief-text">{text}</span> : null}
          {nowLine ? <span className="task-cockpit-brief-now">{nowLine}</span> : null}
        </span>
      ) : null}
    </span>
  );
}
