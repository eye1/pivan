import type { CSSProperties } from "react";
import { layoutContextTreemap } from "../domain/contextTreemap";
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
const COLORS: Record<ContextSegmentId, string> = {
  instructions: "#c3a4e8",
  tools: "#dd94bd",
  conversation: "#79bcea",
  toolActivity: "#e8ba67",
  readMaterial: "#8ec9ac",
  injected: "#c5cb78",
  summaries: "#9eaeeb",
  images: "#e39b77",
  unattributed: "#9298a3",
  empty: "#434951",
};

export function CockpitContextComposition({ sample }: { sample?: ContextComposition | null }) {
  const projection = projectContext(sample);
  const reasons = sample?.estimate?.reasons ?? [];
  const unknown = (id: ContextSegmentId) =>
    (id === "instructions" &&
      (reasons.includes("missing-system") || reasons.includes("unsupported-system-reset"))) ||
    (id === "tools" &&
      (reasons.includes("missing-tool-declarations") ||
        reasons.includes("unsupported-system-reset")));
  const freshness =
    sample?.state === "updating"
      ? "Updating"
      : sample?.state === "stale"
        ? "Stale"
        : sample?.state === "unavailable" && projection
          ? "Stale · read unavailable"
          : null;
  const status = projection
    ? `Estimated${freshness ? ` · ${freshness}` : ""}`
    : sample?.state === "updating"
      ? "Unavailable · Updating"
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
        <span className="cockpit-context-used">
          Used <strong>{projection ? `${projection.usedPercent.toFixed(1)}%` : "—"}</strong>
        </span>
        <span aria-label={`Context freshness: ${status}`}>
          {status}
          {projection && sample?.estimate?.partial ? " · partial attribution" : ""}
        </span>
      </header>
      <div className="cockpit-context-composition-body">
        <svg className="cockpit-context-treemap" viewBox="0 0 120 100" aria-hidden="true">
          {projection ? (
            layoutContextTreemap(projection.segments, 120, 100).map((tile) => (
              <rect
                key={tile.id}
                data-category={tile.id}
                x={tile.x}
                y={tile.y}
                width={tile.width}
                height={tile.height}
                fill={COLORS[tile.id]}
              />
            ))
          ) : (
            <rect className="cockpit-context-placeholder" width="120" height="100" />
          )}
        </svg>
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
          ).map(({ id, percent }) => (
            <div key={id} style={{ "--context-color": COLORS[id] } as CSSProperties}>
              <dt>{CATEGORY_LABELS[id]}</dt>
              <dd>{projection && !unknown(id) ? `${percent.toFixed(1)}%` : "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
      {(projection?.overflow ||
        projection?.scaled ||
        reasons.includes("unsupported-system-reset")) && (
        <span className="cockpit-context-exception">
          {[
            projection?.overflow && "Over capacity · chart clamped",
            projection?.scaled && "Scaled to occupancy",
            reasons.includes("unsupported-system-reset") && "Loadout unavailable",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </section>
  );
}
