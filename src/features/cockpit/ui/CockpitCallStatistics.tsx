import { useEffect, useRef, useState } from "react";
import type { PiCallStatistics } from "../../../shared/piResponseMeasurement";
import type { PiSessionElapsed } from "../../../shared/piSessionStatus";
import { projectSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";

const duration = (ms: number) =>
  ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`;

/** Scalar projection with a visibility-aware presentation clock; never dispatches facts. */
export function CockpitCallStatistics({
  statistics,
  cost,
  elapsed,
  timing,
}: {
  statistics?: PiCallStatistics;
  cost?: number;
  elapsed?: PiSessionElapsed | null;
  timing?: PiSessionTiming | null;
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
  const totals = projectSessionTiming(timing, now);
  const s = statistics?.summary;
  const finalized = s ? s.calls - s.pending : 0;
  const provenance = !s
    ? "Collection unavailable — this runtime has no measured summary."
    : `Observed attempts since collection began; ${statistics?.restored ? "saved summary restored" : "no historical backfill"}. ${statistics?.persistence === "saved" ? "Saved locally." : statistics?.persistence === "loading" ? "Saving/restoring local summary." : statistics?.persistence === "unavailable" ? "Local persistence unavailable; coverage may be partial." : "Ephemeral (not yet saved)."}`;
  const timingBasis =
    " Current-connection frontend-observed wall time, not provider/CPU compute; exclusive known phases only. Unknown/disconnected intervals are unmeasured. Resets on reconnect/session replacement, never restored. May not sum to retained activity Total time or saved call statistics.";
  const rows = [
    {
      label: "Calls",
      value: s ? `${s.calls}` : "—",
      title:
        "Distinct observed response attempts, including pending work; not user prompts or tools.",
    },
    {
      label: "Avg first",
      value: s?.firstMeasuredCount ? duration(s.firstMsSum / s.firstMeasuredCount) : "—",
      title:
        "Average first-output wait: arithmetic average of known first nonempty output waits, including failed/interrupted attempts.",
      coverage:
        s && s.firstMeasuredCount < finalized ? `${s.firstMeasuredCount}/${finalized}` : null,
      coverageTitle: "Measured first outputs / finalized observed attempts.",
    },
    {
      label: "Output",
      value: s?.rateMeasuredCount
        ? `${(s.outputTokensSum / (s.rateDurationMsSum / 1000)).toFixed(1)} tok/s`
        : "—",
      title:
        "Effective output: summed provider-reported output / summed full observed durations of exactly the same eligible successful attempts. Includes initial wait and gaps; not an average of rates or a provider benchmark.",
      coverage:
        s && s.rateMeasuredCount < s.completed ? `${s.rateMeasuredCount}/${s.completed}` : null,
      coverageTitle:
        "Successful attempts eligible for effective output rate / successful observed attempts.",
    },
    {
      label: "Cost",
      value: typeof cost === "number" && Number.isFinite(cost) ? `$${cost.toFixed(2)}` : "—",
      title: "Existing session cost snapshot in dollars.",
    },
    {
      label: "Total time",
      value: elapsed?.label ?? "—",
      title:
        "Unchanged activity elapsed interval: first to last reliable retained activity timestamp, not a live execution clock. Timing totals have different coverage and need not sum to this interval.",
    },
    {
      label: "Idle",
      value: totals ? duration(totals.idle) : "—",
      title:
        "Completed connected operator waits only: between runs on the next run, or exclusive question portions on its matching answer. Excludes initial connection wait and current/final unanswered waits; never inferred from silence." +
        timingBasis,
    },
    {
      label: "Model wait",
      value: totals ? duration(totals.wait) : "—",
      title:
        "Known pre-output and response-boundary wait, explicit retry/backoff or compaction; excludes operator wait and confirmed tools." +
        timingBasis,
    },
    {
      label: "Model stream",
      value: totals ? duration(totals.stream) : "—",
      title:
        "First observed text, visible thinking or tool-argument output to response end, including silent inter-chunk gaps. Empty starts/history are not output." +
        timingBasis,
    },
    {
      label: "Tool execute",
      value: totals ? duration(totals.tool) : "—",
      title:
        "Wall-clock union with at least one confirmed executing tool. Parallel tools count once; argument preparation/output-only receipts do not start execution." +
        timingBasis,
    },
  ];
  const status = !statistics
    ? "Unavailable"
    : statistics.persistence === "saved"
      ? statistics.restored
        ? "Restored"
        : "Saved"
      : statistics.persistence === "loading"
        ? "Saving…"
        : statistics.persistence === "unavailable"
          ? null
          : "Ephemeral";
  return (
    <section
      ref={element}
      className="cockpit-session-widget cockpit-call-statistics"
      aria-label="Session call statistics"
    >
      <dl className="cockpit-call-statistics-values">
        {rows.map(({ label, value, title, coverage, coverageTitle }) => (
          <div key={label} title={title} tabIndex={0}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            {coverage && (
              <span className="cockpit-call-statistics-coverage" title={coverageTitle}>
                {coverage}
              </span>
            )}
          </div>
        ))}
      </dl>
      {status && (
        <span className="cockpit-call-statistics-storage" title={provenance} tabIndex={0}>
          {status}
        </span>
      )}
    </section>
  );
}
