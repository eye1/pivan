import { useState, type ReactNode, type Ref, type SyntheticEvent } from "react";

export function LazyActivityDetails({
  className,
  summaryClassName,
  summary,
  children,
  defaultOpen = false,
  lazy = true,
  onOpenChange,
  detailsRef,
}: {
  className: string;
  summaryClassName: string;
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  lazy?: boolean;
  onOpenChange?: (open: boolean) => void;
  detailsRef?: Ref<HTMLDetailsElement>;
}) {
  const [attached, setAttached] = useState(defaultOpen || !lazy);

  function syncAttachment(event: SyntheticEvent<HTMLDetailsElement>) {
    const open = event.currentTarget.open;
    onOpenChange?.(open);
    if (!lazy) return;
    setAttached(open);
  }

  function attachOnDemand() {
    if (lazy) setAttached(true);
  }

  return (
    <details
      ref={detailsRef}
      className={className}
      open={defaultOpen ? true : undefined}
      onToggle={syncAttachment}
    >
      <summary className={summaryClassName} onClick={attachOnDemand}>
        {summary}
      </summary>
      {!lazy || attached ? children : null}
    </details>
  );
}
