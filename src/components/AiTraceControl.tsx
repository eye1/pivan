import type { ReactNode } from "react";

/** A navigation gesture inside a summary is never a disclosure gesture. */
export function AiTraceControl({
  onInspect,
  label,
  title = label,
  className = "pi-message-trace-control",
  children,
}: {
  onInspect: () => void;
  label: string;
  title?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`${className} pi-trace-control`}
      aria-label={label}
      title={title}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onInspect();
      }}
    >
      {children}
      <span className="pi-trace-navigation-icon" aria-hidden="true">
        ↗
      </span>
    </button>
  );
}
