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

  function attachIfOpening(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open) setAttached(true);
  }

  function attachOnDemand() {
    if (lazy) setAttached(true);
  }

  return (
    <details className={className} open={defaultOpen ? true : undefined} onToggle={attachIfOpening}>
      <summary className={summaryClassName} onClick={attachOnDemand}>
        {summary}
      </summary>
      {attached ? children : null}
    </details>
  );
}
