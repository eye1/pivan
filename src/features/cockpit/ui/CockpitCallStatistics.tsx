import { useEffect, useRef, useState } from "react";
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
}: {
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
  const rows = [
    {
      label: "Cost",
      hint: "Recorded session cost in dollars.",
      value: typeof cost === "number" && Number.isFinite(cost) ? `$${cost.toFixed(2)}` : "—",
      title: "Existing session cost snapshot in dollars.",
    },
    {
      label: "Cache hit",
      hint: "Percentage of recorded input tokens read from cache.",
      value: cacheHitRate === null ? "—" : `${cacheHitRate.toFixed(1)}%`,
      title:
        "Full selected-session recorded usage from Pi, including available saved usage: 100 × cacheRead / (uncached input + cacheRead + cacheWrite). Output excluded; ratio of session sums, not average request rates. Snapshot refreshed with Cost on connection, session changes, completed steps during a run and run settlement, not live streaming. Missing/invalid usage or zero input denominator is unavailable (—).",
    },
    {
      label: "Calls",
      hint: "Observed response attempts, including pending work.",
      value: s ? `${s.calls}` : "—",
      title:
        "Distinct observed response attempts, including pending work; not user prompts or tools.",
    },
    {
      label: "Avg first",
      hint: "Average wait for first output.",
      value: s?.firstMeasuredCount
        ? formatAverageFirstMs(s.firstMsSum / s.firstMeasuredCount)
        : "—",
      title:
        "Average first-output wait: arithmetic average of known first nonempty output waits, including failed/interrupted attempts.",
    },
    {
      label: "Output",
      hint: "Effective output speed, including initial wait and pauses.",
      value: s?.rateMeasuredCount
        ? `${(s.outputTokensSum / (s.rateDurationMsSum / 1000)).toFixed(1)} tok/s`
        : "—",
      title:
        "Effective output: summed provider-reported output / summed full observed durations of exactly the same eligible successful attempts. Includes initial wait and gaps; not an average of rates or a provider benchmark.",
    },
  ];
  const trailingRows: { label: string; value: string; hint: string; title: string }[] = [];
  const count = normalizeSessionCompactionCount(compactionCount);
  if (count !== null && count > 0) {
    trailingRows.push({
      label: "Compactions",
      hint: "Successful compactions in the saved session.",
      value: String(count),
      title:
        "Successful manual and automatic compactions persisted across the entire selected saved Pi session, including retained branches and previous connections. Authoritative snapshot refreshed on connection, session changes, completed steps, successful compaction and settlement; not a live attempt counter.",
    });
  }
  const savedUsers = normalizeSessionUserMessageCount(userMessageCount);
  if (savedUsers !== null && savedUsers > 1) {
    trailingRows.push({
      label: "Operator messages",
      hint: "Saved user messages minus the assumed initial prompt.",
      value: String(savedUsers - 1),
      title:
        "Saved user messages minus one assumed initial prompt, including retained branches. Origin is not classified: automated user messages count, and plain Pi sessions use the same subtraction. Snapshot refreshed on connection, session changes, completed steps, successful compaction and settlement; not live streaming or display-history length.",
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
              <div key={label} title={hint} tabIndex={0}>
                <dt>{label}</dt>
                <dd>{value}</dd>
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
      <details
        className="measurement-details"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.open = false;
        }}
      >
        <summary>Measurement details</summary>
        <div className="measurement-details-content">
          <p>
            Calls, Avg first and Output cover observed attempts since measurement collection began,
            including available restored statistics; they do not promise complete transcript
            coverage. Unavailable values show —, not zero.
          </p>
          {[...rows, ...trailingRows].map(({ label, title }) => (
            <p key={label}>
              <strong>{label}:</strong> {title}
            </p>
          ))}
        </div>
      </details>
    </section>
  );
}
