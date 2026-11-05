import type { TimingPresentationInput } from "../domain/timingPresentation";
import { activityTiming } from "../domain/activityTiming";
import { useTimingPresentation } from "../hooks/useTimingPresentation";
import { CockpitTimingBreakdown } from "./CockpitTimingBreakdown";

/** Separate read-only widget; collection remains session-interaction owned. */
export function CockpitActivityTiming(input: TimingPresentationInput) {
  const { element, sample, onInteractionChange } = useTimingPresentation(input);
  const activity = activityTiming(sample.totals, sample.elapsed?.ms);
  return (
    <section
      ref={element}
      className="cockpit-session-widget cockpit-activity-timing"
      aria-label="Activity timing"
    >
      <div className="cockpit-session-widget-header">
        <h3>Activity timing</h3>
      </div>
      <CockpitTimingBreakdown
        activity
        totals={activity.totals}
        partial={activity.partial}
        messagesUnavailable={activity.messagesUnavailable}
        elapsed={sample.elapsed}
        identity={input.identity}
        onInteractionChange={onInteractionChange}
        comparison={{ available: true, mismatch: null }}
      />
    </section>
  );
}
