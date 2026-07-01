import { useState, type ReactNode, type SyntheticEvent } from "react";

export function LazyActivityDetails({
  className,
  summaryClassName,
  summary,
  children,
  defaultOpen = false,
  lazy = true,
}: {
  className: string;
  summaryClassName: string;
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  lazy?: boolean;
}) {
  const [attached, setAttached] = useState(defaultOpen || !lazy);

  function syncAttachment(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!lazy) return;
    setAttached(event.currentTarget.open);
  }

  function attachOnDemand() {
    if (lazy) setAttached(true);
  }

  return (
    <details className={className} open={defaultOpen ? true : undefined} onToggle={syncAttachment}>
      <summary className={summaryClassName} onClick={attachOnDemand}>
        {summary}
      </summary>
      {!lazy || attached ? children : null}
    </details>
  );
}
