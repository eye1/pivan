import type { PiTimingTotals } from "../../../shared/piSessionTiming";
import type { PiSessionElapsed } from "../../../shared/piSessionStatus";
import { activityTiming } from "../domain/activityTiming";
import { CockpitTimingBreakdown } from "./CockpitTimingBreakdown";

/** Peer chart in the summary; shares its existing sampled timing input. */
export function CockpitActivityTiming({
  totals,
  elapsed,
  identity,
  onInteractionChange,
}: {
  totals: PiTimingTotals | null;
  elapsed?: PiSessionElapsed | null;
  identity?: string;
  onInteractionChange?: (active: boolean) => void;
}) {
  const activity = activityTiming(totals, elapsed?.ms);
  return (
    <section className="cockpit-activity-timing" aria-label="Activity timing">
      <CockpitTimingBreakdown
        activity
        legendPercentages={false}
        heading="Activity timing"
        totals={activity.totals}
        partial={activity.partial}
        messagesUnavailable={activity.messagesUnavailable}
        elapsed={elapsed}
        identity={identity}
        onInteractionChange={onInteractionChange}
        comparison={{ available: true, mismatch: null }}
      />
    </section>
  );
}
