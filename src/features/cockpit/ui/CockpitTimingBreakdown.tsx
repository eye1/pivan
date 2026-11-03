import { useId } from "react";
import { formatSessionElapsedMs, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import { timingBreakdown, validTimingMs, type TimingComponents } from "../domain/timingBreakdown";

const basis =
  " Frontend-observed wall time, not provider/CPU compute; exclusive known phases only. Validated numeric checkpoints recover on Resume; offline/reset gaps and observations after the last durable checkpoint are not reconstructed. Same-native UI reset retains captured observations only. Coverage differs from retained activity Total and saved call statistics.";
const components = [
  {
    key: "wait",
    colorClass: "cockpit-timing-wait",
    label: "Model wait",
    title:
      "Known pre-output and response-boundary wait, explicit retry/backoff or compaction; excludes operator wait and confirmed tools.",
  },
  {
    key: "stream",
    colorClass: "cockpit-timing-stream",
    label: "Model stream",
    title:
      "First observed text, visible thinking or tool-argument output to response end, including silent inter-chunk gaps. Empty starts/history are not output.",
  },
  {
    key: "tool",
    colorClass: "cockpit-timing-tool",
    label: "Tool execute",
    title:
      "Wall-clock union with at least one confirmed executing tool. Parallel tools count once; argument preparation/output-only receipts do not start execution.",
  },
  {
    key: "idle",
    colorClass: "cockpit-timing-idle",
    label: "Idle",
    title:
      "Completed connected operator waits only: between runs on the next run, or exclusive question portions on its matching answer. Excludes initial connection wait and current/final unanswered waits; never inferred from silence.",
  },
  {
    key: "unknown",
    colorClass: "cockpit-timing-unknown",
    label: "Unknown",
    title:
      "Positive remainder of retained Total after known timing coverage. May include offline/unobserved intervals; not measured active work. Unavailable when Total or supplied known coverage is invalid.",
  },
] as const;
const chartBasis =
  "Slices show relative shares of known categories plus the derived Unknown remainder, normalized to their displayed sum, not reported Total.";
const totalBasis =
  "Unchanged activity elapsed interval: first to last reliable retained activity timestamp, not a live execution clock. Timing totals have different coverage and need not sum to this interval.";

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
        title={chartBasis}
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
          <div title={totalBasis} tabIndex={0}>
            <dt>Total</dt>
            <dd>{validTimingMs(elapsed?.ms) ? elapsed?.label : "—"}</dd>
          </div>
        </dl>
      </div>
      <dl className="cockpit-timing-legend">
        {components.map(({ key, colorClass, label, title }) => (
          <div key={key} title={title + basis} tabIndex={0}>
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
