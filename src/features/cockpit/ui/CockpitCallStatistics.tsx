import type { PiCallStatistics } from "../../../shared/piResponseMeasurement";

const duration = (ms: number) =>
  ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`;

/** Authoritative scalar projection only: no history scans, IO or presentation timer. */
export function CockpitCallStatistics({ statistics }: { statistics?: PiCallStatistics }) {
  const s = statistics?.summary;
  const finalized = s ? s.calls - s.pending : 0;
  const provenance = !s
    ? "Collection unavailable — this runtime has no measured summary."
    : `Observed attempts since collection began; ${statistics?.restored ? "saved summary restored" : "no historical backfill"}. ${statistics?.persistence === "saved" ? "Saved locally." : statistics?.persistence === "loading" ? "Saving/restoring local summary." : statistics?.persistence === "unavailable" ? "Local persistence unavailable; coverage may be partial." : "Ephemeral (not yet saved)."}`;
  const rows = [
    {
      label: "Calls",
      value: s ? `${s.calls}` : "—",
      title:
        "Distinct observed response attempts, including pending work; not user prompts or tools.",
      coverage: s?.pending ? `${s.pending} pending` : null,
    },
    {
      label: "Retries",
      value: s ? `${s.retries}` : "—",
      title: "Distinct observed scheduled retry boundaries; not the diagnostic attempt ordinal.",
    },
    {
      label: "Failures",
      value: s ? `${s.failures}` : "—",
      title:
        "Explicit assistant failures only; cancellation and incomplete observations are separate.",
      coverage:
        s && s.incomplete + s.cancelled + s.interrupted > 0
          ? `${s.incomplete + s.cancelled + s.interrupted} other`
          : null,
      coverageTitle: s
        ? `${s.incomplete} incomplete; ${s.cancelled} cancelled; ${s.interrupted} interrupted. These are not failures.`
        : undefined,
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
      label: "Total first",
      value: s?.firstMeasuredCount ? duration(s.firstMsSum) : "—",
      title:
        "Total first-output wait: a measured subset of total model-response time, not an additional duration to add. Same coverage as Avg first.",
    },
    {
      label: "Response",
      value: s?.durationMeasuredCount ? duration(s.durationMsSum) : "—",
      title:
        "Total model-response time: measured finalized response attempts, excluding tools, backoff, questions and compaction; not session elapsed time.",
      coverage:
        s && s.durationMeasuredCount < finalized ? `${s.durationMeasuredCount}/${finalized}` : null,
      coverageTitle: "Measured finalized timings / finalized observed attempts.",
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
          ? "Unsaved"
          : "Ephemeral";
  return (
    <section
      className="cockpit-session-widget cockpit-call-statistics"
      aria-label="Session call statistics"
    >
      <dl className="cockpit-call-statistics-values">
        {rows.map(({ label, value, title, coverage, coverageTitle }) => (
          <div key={label} title={title}>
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
      <span className="cockpit-call-statistics-storage" title={provenance}>
        {status}
      </span>
    </section>
  );
}
