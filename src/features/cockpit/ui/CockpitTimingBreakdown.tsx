import { useId } from "react";
import { formatSessionElapsedMs, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import { timingBreakdown, validTimingMs, type TimingComponents } from "../domain/timingBreakdown";

const basis =
  " Current-connection frontend-observed wall time, not provider/CPU compute; exclusive known phases only. Unknown/disconnected intervals are unmeasured. Resets on reconnect/session replacement. Same-native UI reset retains captured observations only, excluding the reset gap. May not sum to retained activity Total time or saved call statistics.";
const components = [
  {
    key: "wait",
    colorClass: "cockpit-timing-wait",
    label: "Model wait",
    hint: "Known model waits, including retries and compaction.",
    title:
      "Known pre-output and response-boundary wait, explicit retry/backoff or compaction; excludes operator wait and confirmed tools.",
  },
  {
    key: "stream",
    colorClass: "cockpit-timing-stream",
    label: "Model stream",
    hint: "Time from first output to response end, including pauses.",
    title:
      "First observed text, visible thinking or tool-argument output to response end, including silent inter-chunk gaps. Empty starts/history are not output.",
  },
  {
    key: "tool",
    colorClass: "cockpit-timing-tool",
    label: "Tool execute",
    hint: "Time with at least one confirmed tool executing.",
    title:
      "Wall-clock union with at least one confirmed executing tool. Parallel tools count once; argument preparation/output-only receipts do not start execution.",
  },
  {
    key: "idle",
    colorClass: "cockpit-timing-idle",
    label: "Idle",
    hint: "Completed connected operator waits only.",
    title:
      "Completed connected operator waits only: between runs on the next run, or exclusive question portions on its matching answer. Excludes initial connection wait and current/final unanswered waits; never inferred from silence.",
  },
] as const;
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
  const { shares, mismatch } = timingBreakdown(totals, elapsed?.ms);
  let offset = 0;
  return (
    <section className="cockpit-timing" aria-label="Timing breakdown">
      <div
        className="cockpit-timing-chart"
        tabIndex={0}
        aria-describedby={descriptionId}
        title="Relative shares of observed timing, not reported Total."
      >
        <span id={descriptionId} className="cockpit-timing-description">
          Slices show relative shares of four observed categories, normalized to their own sum, not
          reported Total. {shares ? "" : "No complete positive breakdown to draw."}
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
            <dd>{validTimingMs(totals?.[key]) ? formatSessionElapsedMs(totals![key]) : "—"}</dd>
          </div>
        ))}
      </dl>
      {/* Keep the compact note row mounted so live discrepancies do not move adjacent widgets. */}
      <p className="cockpit-timing-note" aria-hidden={mismatch ? undefined : true}>
        {mismatch}
      </p>
      <details
        className="measurement-details"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.open = false;
        }}
      >
        <summary>Timing details</summary>
        <div className="measurement-details-content">
          <p>{basis.trim()}</p>
          <p>
            <strong>Total:</strong> {totalBasis}
          </p>
          <p>
            Slices show relative shares of four observed categories, normalized to their own sum,
            not reported Total. Missing epochs show —; measured zeros remain zero.
          </p>
          {components.map(({ key, label, title }) => (
            <p key={key}>
              <strong>{label}:</strong> {title}
            </p>
          ))}
        </div>
      </details>
    </section>
  );
}
