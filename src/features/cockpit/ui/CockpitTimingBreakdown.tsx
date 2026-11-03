import { useId } from "react";
import { formatSessionElapsedMs, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import { timingBreakdown, validTimingMs, type TimingComponents } from "../domain/timingBreakdown";

const components = [
  {
    key: "wait",
    colorClass: "cockpit-timing-wait",
    label: "Model wait",
    hint: "Known model waits, including retries and compaction.",
  },
  {
    key: "stream",
    colorClass: "cockpit-timing-stream",
    label: "Model stream",
    hint: "Time from first output to response end, including pauses.",
  },
  {
    key: "tool",
    colorClass: "cockpit-timing-tool",
    label: "Tool execute",
    hint: "Time with at least one confirmed tool executing.",
  },
  {
    key: "idle",
    colorClass: "cockpit-timing-idle",
    label: "Idle",
    hint: "Completed connected operator waits only.",
  },
  {
    key: "unknown",
    colorClass: "cockpit-timing-unknown",
    label: "Unknown",
    hint: "Retained Total not covered by known timing; not measured work.",
  },
] as const;
const chartBasis =
  "Slices show relative shares of known categories plus the derived Unknown remainder, normalized to their displayed sum, not reported Total.";

export function CockpitTimingBreakdown({
  totals,
  elapsed,
}: {
  totals: TimingComponents | null;
  elapsed?: PiSessionElapsed | null;
}) {
  const descriptionId = useId();
  const { shares, mismatch, unknown } = timingBreakdown(totals, elapsed?.ms);
  const displayed = { ...totals, unknown };
  let offset = 0;
  return (
    <section className="cockpit-timing" aria-label="Timing breakdown">
      <div
        className="cockpit-timing-chart"
        tabIndex={0}
        aria-describedby={descriptionId}
        title="Relative shares of known timing plus Unknown, not reported Total."
      >
        <span id={descriptionId} className="cockpit-timing-description">
          {chartBasis} {shares ? "" : "No valid positive breakdown to draw."}
        </span>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="cockpit-timing-track" cx="50" cy="50" r="44" />
          {shares?.map((share, index) => {
            const start = offset;
            offset += share * 100;
            return share > 0 ? (
              <circle
                key={components[index].key}
                className={`cockpit-timing-slice ${components[index].colorClass}`}
                cx="50"
                cy="50"
                r="44"
                pathLength="100"
                strokeDasharray={`${share * 100} ${100 - share * 100}`}
                strokeDashoffset={-start}
                transform="rotate(-90 50 50)"
              />
            ) : null;
          })}
        </svg>
        <dl className="cockpit-timing-total">
          <div title="Time from first to last retained activity." tabIndex={0}>
            <dt>Total</dt>
            <dd>{validTimingMs(elapsed?.ms) ? elapsed?.label : "—"}</dd>
          </div>
        </dl>
      </div>
      <dl className="cockpit-timing-legend">
        {components.map(({ key, colorClass, label, hint }) => (
          <div key={key} title={hint} tabIndex={0}>
            <dt>
              <span aria-hidden="true" className={`cockpit-timing-key ${colorClass}`} />
              {label}
            </dt>
            <dd>{validTimingMs(displayed[key]) ? formatSessionElapsedMs(displayed[key]!) : "—"}</dd>
          </div>
        ))}
      </dl>
      {/* Keep the compact note row mounted so live discrepancies do not move adjacent widgets. */}
      <p className="cockpit-timing-note" aria-hidden={mismatch ? undefined : true}>
        {mismatch}
      </p>
    </section>
  );
}
