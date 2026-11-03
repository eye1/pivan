import { useEffect, useRef, useState } from "react";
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
import { projectSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";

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
  contextComposition?: import("../../../shared/contextComposition").ContextComposition | null;
}) {
  const element = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const ticking = Boolean(timing?.phase && timing.phase !== "idle");
  useEffect(() => {
    if (!ticking) return;
    let visible = typeof IntersectionObserver === "undefined";
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = () => {
      clearInterval(timer);
      timer = undefined;
      if (visible && !document.hidden) {
        setNow(Date.now());
        timer = setInterval(() => setNow(Date.now()), 250);
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            update();
          });
    if (element.current) observer?.observe(element.current);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      clearInterval(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ticking]);
  const totals = timing?.observed === false ? null : projectSessionTiming(timing, now);
  const cacheHitRate = deriveCacheHitRate(usage);
  const s = statistics?.summary;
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
      hint: "Average wait for first output.",
      value: s?.firstMeasuredCount
        ? formatAverageFirstMs(s.firstMsSum / s.firstMeasuredCount)
        : "—",
    },
    {
      label: "Output",
      hint: "Effective output speed, including initial wait and pauses.",
      value: s?.rateMeasuredCount
        ? `${(s.outputTokensSum / (s.rateDurationMsSum / 1000)).toFixed(1)} tok/s`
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
      label: "Operator messages",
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
      <div className="cockpit-call-statistics-layout">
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
        <CockpitTimingBreakdown totals={totals} elapsed={elapsed} />
        <CockpitContextComposition sample={contextComposition} />
      </div>
    </section>
  );
}
