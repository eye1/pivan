import { useTimingPresentation } from "../../session-interaction/hooks/useTimingPresentation";
import { CockpitTimingBreakdown } from "./CockpitTimingBreakdown";

export function CockpitSessionTiming({ sessionId }: { sessionId: string }) {
  const { element, sample, onInteractionChange } = useTimingPresentation(sessionId);
  return (
    <CockpitTimingBreakdown
      elementRef={element}
      totals={sample?.totals ?? null}
      legendPercentages={false}
      elapsed={sample?.elapsed}
      comparison={sample?.comparison}
      identity={sample?.input.identity}
      onInteractionChange={onInteractionChange}
    />
  );
}
