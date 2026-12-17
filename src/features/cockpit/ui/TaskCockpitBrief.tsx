import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function TaskCockpitBrief({
  children,
  label = "Task brief",
  scrollable = false,
}: {
  children: ReactNode;
  label?: string;
  scrollable?: boolean;
}) {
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
        <div
          id={popoverId}
          role="dialog"
          aria-label={label}
          className="task-cockpit-brief-popover"
          tabIndex={scrollable ? 0 : undefined}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
