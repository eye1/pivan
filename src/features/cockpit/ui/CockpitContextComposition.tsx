import type { CSSProperties } from "react";
import {
  projectContext,
  type ContextComposition,
  type ContextSegmentId,
} from "../../../shared/contextComposition";

const CATEGORY_LABELS: Record<ContextSegmentId, string> = {
  instructions: "Instructions",
  tools: "Tool definitions",
  conversation: "Conversation",
  toolActivity: "Tool activity",
  readMaterial: "Read material",
  injected: "Injected context",
  summaries: "Summaries",
  images: "Images/attachments",
  unattributed: "Unattributed occupied",
  empty: "Empty / remaining",
};
const COLORS = [
  "#c3a4e8",
  "#dd94bd",
  "#79bcea",
  "#e8ba67",
  "#8ec9ac",
  "#c5cb78",
  "#9eaeeb",
  "#e39b77",
  "#9298a3",
  "#434951",
];

export function CockpitContextComposition({ sample }: { sample?: ContextComposition | null }) {
  const projection = projectContext(sample);
  const reasons = sample?.estimate?.reasons ?? [];
  const unknown = (id: ContextSegmentId) =>
    (id === "instructions" &&
      (reasons.includes("missing-system") || reasons.includes("unsupported-system-reset"))) ||
    (id === "tools" &&
      (reasons.includes("missing-tool-declarations") ||
        reasons.includes("unsupported-system-reset")));
  const status = projection
    ? "Estimated"
    : sample?.state === "updating"
      ? "Updating"
      : sample?.state === "stale"
        ? "Stale — updating at next boundary"
        : "Unavailable";
  return (
    <section
      className="cockpit-context-composition"
      aria-label="Context composition"
      title={
        sample?.identity
          ? `Observed ${sample.identity.model} · Pi ${sample.identity.logicalSessionId} · context generation ${sample.identity.requestGeneration}${sample.sampledAt ? ` · ${new Date(sample.sampledAt).toISOString()}` : ""}`
          : undefined
      }
    >
      <header>
        <h3>Context composition</h3>
        <span>
          {status}
          {projection && sample?.estimate?.partial ? " · partial attribution" : ""}
        </span>
      </header>
      <div className="cockpit-context-composition-body">
        <div className="cockpit-context-donut" aria-hidden="true">
          <svg viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="44" stroke="#555b65" />
            {projection?.segments.map(({ id, percent }, index, segments) =>
              percent > 0 ? (
                <circle
                  key={id}
                  cx="50"
                  cy="50"
                  r="44"
                  pathLength="100"
                  stroke={COLORS[index]}
                  strokeDasharray={`${percent} ${100 - percent}`}
                  strokeDashoffset={
                    -segments.slice(0, index).reduce((sum, value) => sum + value.percent, 0)
                  }
                  transform="rotate(-90 50 50)"
                />
              ) : null,
            )}
          </svg>
          <div>
            <span>Used</span>
            <strong>{projection ? `${projection.usedPercent.toFixed(1)}%` : "—"}</strong>
          </div>
        </div>
        <dl
          aria-label={
            projection?.overflow
              ? "Clamped shares of occupied total (over capacity)"
              : "Estimated shares of total model capacity"
          }
        >
          {(
            projection?.segments ??
            Object.keys(CATEGORY_LABELS).map((id) => ({ id: id as ContextSegmentId, percent: 0 }))
          ).map(({ id, percent }, index) => (
            <div key={id} style={{ "--context-color": COLORS[index] } as CSSProperties}>
              <dt>{CATEGORY_LABELS[id]}</dt>
              <dd>{projection && !unknown(id) ? `${percent.toFixed(1)}%` : "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="cockpit-context-basis">
        {projection
          ? `Of ${sample?.capacity?.toLocaleString()} token capacity. `
          : "No fresh capacity/occupancy snapshot. "}
        {projection?.overflow
          ? "Over capacity: chart clamped to occupied total; used percentage is not clamped. "
          : ""}
        {projection?.scaled ? "Heuristic shares scaled to Pi occupancy. " : ""}
        {reasons.includes("unsupported-system-reset")
          ? "Unsupported system reset; loadout attribution unavailable. "
          : ""}
        Text/schema ≈ characters ÷ 4; images ≈ 1,200 tokens each. Provider conversion may differ.
        {projection
          ? " Observed snapshot, not an atomic provider request."
          : " Unknown is not Empty."}
      </p>
    </section>
  );
}
