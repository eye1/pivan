import { useCallback, useRef } from "react";
import { CockpitActivityTiming } from "./CockpitActivityTiming";
import { correctedTiming } from "../domain/activityTiming";
import { useTimingPresentation } from "../hooks/useTimingPresentation";
import type { TimingPresentationInput } from "../domain/timingPresentation";
import type { NohupCalls } from "../domain/nohupCalls";
import { CockpitTimingBreakdown } from "./CockpitTimingBreakdown";
import { CockpitContextComposition } from "./CockpitContextComposition";
import type { PiCallStatistics } from "../../../shared/piResponseMeasurement";
import {
  deriveCacheHitRate,
  normalizeSessionCompactionCount,
  normalizeSessionUserMessageCount,
  formatSessionElapsedMs,
  type PiSessionElapsed,
  type PiSessionUsage,
} from "../../../shared/piSessionStatus";
import type { PiSessionTiming } from "../../../shared/piSessionTiming";

/** Avg first alone rounds sub-hour seconds to tenths, carrying before splitting units. */
function formatAverageFirstMs(ms: number): string {
  if (ms >= 3_600_000) return formatSessionElapsedMs(ms);
  const tenths = Math.round(ms / 100);
  if (tenths >= 36_000) return formatSessionElapsedMs(tenths * 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor(tenths / 10) % 60;
  const fraction = tenths % 10 ? `.${tenths % 10}` : "";
  const label = `${String(seconds).padStart(minutes ? 2 : 1, "0")}${fraction}s`;
  return minutes ? `${minutes}m ${label}` : label;
}

/** Scalar projection with a visibility-aware presentation clock; never dispatches facts. */
export function CockpitCallStatistics({
  statistics,
  cost,
  usage,
  compactionCount,
  userMessageCount,
  elapsed,
  timing,
  timingPresentation,
  includeActivityTiming = false,
  contextComposition,
  nohupCalls,
  onInspectTool,
}: {
  nohupCalls?: NohupCalls | null;
  onInspectTool?: (toolId: string) => void;
  statistics?: PiCallStatistics;
  cost?: number | null;
  usage?: PiSessionUsage | null;
  compactionCount?: number | null;
  userMessageCount?: number | null;
  elapsed?: PiSessionElapsed | null;
  timing?: PiSessionTiming | null;
  timingPresentation?: Omit<TimingPresentationInput, "timing" | "elapsed">;
  /** The complete Indicators summary includes the additional peer chart. */
  includeActivityTiming?: boolean;
  contextComposition?: import("../../../shared/contextComposition").ContextComposition | null;
}) {
  const { element, sample, onInteractionChange } = useTimingPresentation({
    ...timingPresentation,
    timing,
    elapsed,
  });
  const interactions = useRef({ original: false, activity: false });
  const onOriginalInteraction = useCallback(
    (active: boolean) => {
      interactions.current.original = active;
      onInteractionChange(active || interactions.current.activity);
    },
    [onInteractionChange],
  );
  const onActivityInteraction = useCallback(
    (active: boolean) => {
      interactions.current.activity = active;
      onInteractionChange(active || interactions.current.original);
    },
    [onInteractionChange],
  );
  const corrected = correctedTiming(sample.totals);
  const cacheHitRate = deriveCacheHitRate(usage);
  const s = statistics?.summary;
  const answer = s?.answer;
  const text = s?.text;
  const nohupTarget = nohupCalls?.mostRecentId;
  const nohupValue =
    !nohupCalls || (nohupCalls.count === 0 && nohupCalls.unavailableInputs > 0)
      ? "—"
      : String(nohupCalls.count);
  const nohupHint = !nohupCalls
    ? "Recorded Bash command inputs unavailable."
    : nohupCalls.unavailableInputs > 0
      ? "Recorded Bash calls containing nohup; some inputs unavailable, full history unknown."
      : "Recorded Bash calls containing nohup; full history unknown.";
  const rows = [
    {
      label: "Cost",
      hint: "Recorded session cost in dollars.",
      value: typeof cost === "number" && Number.isFinite(cost) ? `$${cost.toFixed(2)}` : "—",
    },
    {
      label: "Cache hit",
      hint: "Percentage of recorded input tokens read from cache.",
      value: cacheHitRate === null ? "—" : `${cacheHitRate.toFixed(1)}%`,
    },
    {
      label: "Calls",
      hint: "Observed response attempts, including pending work.",
      value: s ? `${s.calls}` : "—",
    },
    {
      label: "Avg first",
      hint: "Average wait through thinking to first text or tool arguments; legacy samples excluded.",
      value: answer?.firstMeasuredCount
        ? formatAverageFirstMs(answer.firstMsSum / answer.firstMeasuredCount)
        : "—",
    },
    {
      label: "Output",
      hint: "Approximate text speed over matching text start/end time; thinking and tools excluded.",
      value: text?.rateMeasuredCount
        ? `~${(text.outputTokensSum / (text.outputMsSum / 1000)).toFixed(1)} tok/s`
        : "—",
    },
    {
      label: "Nohup calls",
      hint: nohupHint,
      value: nohupValue,
    },
  ];
  const trailingRows: { label: string; value: string; hint: string }[] = [];
  const count = normalizeSessionCompactionCount(compactionCount);
  if (count !== null && count > 0) {
    trailingRows.push({
      label: "Compactions",
      hint: "Successful compactions in the saved session.",
      value: String(count),
    });
  }
  const savedUsers = normalizeSessionUserMessageCount(userMessageCount);
  if (savedUsers !== null && savedUsers > 1) {
    trailingRows.push({
      label: "Operator replies",
      hint: "Saved user messages minus the assumed initial prompt.",
      value: String(savedUsers - 1),
    });
  }
  return (
    <section
      ref={element}
      className="cockpit-session-widget cockpit-call-statistics"
      aria-label="Session call statistics"
    >
      <div
        className={`cockpit-call-statistics-layout${includeActivityTiming ? " cockpit-call-statistics-layout--activity" : ""}`}
      >
        <div className="cockpit-call-statistics-metrics">
          <dl className="cockpit-call-statistics-values">
            {rows.map(({ label, value, hint }) => (
              <div
                key={label}
                title={hint}
                tabIndex={label === "Nohup calls" && nohupTarget && onInspectTool ? undefined : 0}
              >
                <dt>{label}</dt>
                <dd>
                  {label === "Nohup calls" && nohupTarget && onInspectTool ? (
                    <button
                      type="button"
                      className="cockpit-nohup-inspect"
                      aria-label={`Nohup calls: ${value}. Inspect most recent match in AI Trace`}
                      onClick={() => onInspectTool(nohupTarget)}
                    >
                      {value}
                    </button>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {trailingRows.length > 0 && (
            <dl className="cockpit-call-statistics-values cockpit-call-statistics-extra">
              {trailingRows.map(({ label, value, hint }) => (
                <div key={label} title={hint} tabIndex={0}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <CockpitTimingBreakdown
          totals={corrected.totals}
          legendPercentages={!includeActivityTiming}
          heading={includeActivityTiming ? "Session timing" : undefined}
          partial={corrected.partial}
          elapsed={sample.elapsed}
          comparison={sample.comparison}
          identity={timingPresentation?.identity}
          onInteractionChange={onOriginalInteraction}
        />
        {includeActivityTiming && (
          <CockpitActivityTiming
            totals={sample.totals}
            elapsed={sample.elapsed}
            identity={timingPresentation?.identity}
            onInteractionChange={onActivityInteraction}
          />
        )}
        <CockpitContextComposition sample={contextComposition} />
      </div>
    </section>
  );
}
