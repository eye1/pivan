import type { PiCallStatistics } from "../../../shared/piResponseMeasurement";

const duration = (ms: number) =>
  ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`;

/** Authoritative scalar projection only: no history scans, IO or presentation timer. */
export function CockpitCallStatistics({ statistics }: { statistics?: PiCallStatistics }) {
  const s = statistics?.summary;
  const finalized = s ? s.calls - s.pending : 0;
  const rows = [
    [
      "Calls",
      s ? `${s.calls}` : "—",
      "Distinct observed response attempts, including pending work; not user prompts or tools.",
    ],
    [
      "Retries",
      s ? `${s.retries}` : "—",
      "Distinct observed scheduled retry boundaries; not the diagnostic attempt ordinal.",
    ],
    [
      "Failures",
      s ? `${s.failures}` : "—",
      "Explicit assistant failures only; cancellation and incomplete observations are separate.",
    ],
    [
      "Average first-output wait",
      s?.firstMeasuredCount ? duration(s.firstMsSum / s.firstMeasuredCount) : "—",
      "Arithmetic average of known first nonempty output waits, including failed/interrupted attempts.",
    ],
    [
      "Total first-output wait",
      s?.firstMeasuredCount ? duration(s.firstMsSum) : "—",
      "A measured subset of total model-response time, not an additional duration to add.",
    ],
    [
      "Total model-response time",
      s?.durationMeasuredCount ? duration(s.durationMsSum) : "—",
      "Measured finalized response attempts, excluding tools, backoff, questions and compaction; not session elapsed time.",
    ],
    [
      "Effective output",
      s?.rateMeasuredCount
        ? `${(s.outputTokensSum / (s.rateDurationMsSum / 1000)).toFixed(1)} tok/s`
        : "—",
      "Summed provider-reported output / summed full observed durations of exactly the same eligible successful attempts. Includes initial wait and gaps; not an average of rates or a provider benchmark.",
    ],
  ];
  return (
    <section
      className="cockpit-session-widget cockpit-call-statistics"
      aria-label="Session call statistics"
    >
      <div className="cockpit-session-widget-header">
        <div>
          <h3>Session call statistics</h3>
          <p>
            {!s
              ? "Collection unavailable — this runtime has no measured summary."
              : `Observed attempts since collection began · ${statistics?.restored ? "saved summary restored" : "no historical backfill"} · ${statistics?.persistence === "saved" ? "saved locally" : statistics?.persistence === "loading" ? "restoring local summary" : statistics?.persistence === "unavailable" ? "local persistence unavailable; coverage may be partial" : "ephemeral (not yet saved)"}`}
          </p>
        </div>
      </div>
      <dl className="cockpit-call-statistics-values">
        {rows.map(([label, value, title]) => (
          <div key={label} title={title}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {s && (
        <p className="cockpit-call-statistics-coverage">
          Coverage: {s.durationMeasuredCount}/{finalized} finalized timings · {s.firstMeasuredCount}
          /{finalized} first outputs · {s.rateMeasuredCount}/{s.completed} successful rates ·{" "}
          {s.pending} pending · {s.incomplete} incomplete · {s.cancelled} cancelled ·{" "}
          {s.interrupted} interrupted. First-output wait is part of response time.
        </p>
      )}
    </section>
  );
}
