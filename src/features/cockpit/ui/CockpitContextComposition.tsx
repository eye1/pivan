import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { layoutContextTreemap } from "../domain/contextTreemap";
import { groupContextDisplay, type ContextDisplayId } from "../domain/contextDisplay";
import {
  projectContext,
  type ContextComposition,
  type ContextSegmentId,
} from "../../../shared/contextComposition";
import { formatContextWindow } from "../../../shared/piSessionStatus";

const CATEGORY_LABELS: Record<ContextDisplayId | "unavailable", string> = {
  instructions: "Instructions",
  tools: "Tool definitions",
  conversation: "Conversation",
  toolActivity: "Tool activity",
  readMaterial: "Read material",
  injected: "Injected context",
  summaries: "Summaries",
  images: "attachments",
  unattributed: "Unattributed",
  empty: "Free",
  other: "Other",
  unavailable: "Unavailable",
};
const COLORS: Record<ContextDisplayId | "unavailable", string> = {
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
  other: "#6ca8a6",
  unavailable: "#555b65",
};

export function CockpitContextComposition({ sample }: { sample?: ContextComposition | null }) {
  const descriptionId = useId();
  const [disclosure, setDisclosure] = useState<{
    id: string;
    anchor: Element;
    sample: typeof sample;
  } | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const dismiss = () => {
    cancelClose();
    setDisclosure(null);
  };
  if (disclosure && disclosure.sample !== sample) setDisclosure(null);
  const active = disclosure?.sample === sample ? disclosure : null;
  useEffect(() => {
    if (!active) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDisclosure(null);
    };
    const close = () => setDisclosure(null);
    const initial = active.anchor.getBoundingClientRect();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            const current = active.anchor.getBoundingClientRect();
            if (
              current.x !== initial.x ||
              current.y !== initial.y ||
              current.width !== initial.width ||
              current.height !== initial.height
            )
              close();
          });
    observer?.observe(active.anchor);
    const section = active.anchor.closest(".cockpit-context-composition");
    if (section) observer?.observe(section);
    document.addEventListener("keydown", onEscape);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      observer?.disconnect();
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [active]);
  useEffect(
    () => () => {
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    },
    [],
  );
  const reveal = (event: { currentTarget: Element }) => {
    cancelClose();
    const anchor = event.currentTarget;
    const id = anchor.getAttribute("data-context-disclosure")!;
    setDisclosure({ id, anchor, sample });
  };
  const trigger = {
    onMouseEnter: reveal,
    onMouseLeave: () => {
      cancelClose();
      closeTimer.current = setTimeout(() => setDisclosure(null), 120);
    },
    onFocus: reveal,
    onBlur: dismiss,
  };
  const projection = projectContext(sample);
  const capacityLabel = projection ? formatContextWindow(sample?.capacity) : null;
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
    ? sample?.state === "unavailable"
      ? "Read unavailable"
      : null
    : "Unavailable";
  const grouped = groupContextDisplay(projection?.segments ?? []);
  const legend: { id: ContextDisplayId | "unavailable"; value: string; detail: string }[] =
    projection
      ? grouped.legend.map(({ id, percent, members }) => ({
          id,
          value: `${percent.toFixed(1)}%`,
          detail:
            id === "other"
              ? ` Includes ${members.map((member) => `${CATEGORY_LABELS[member.id]} · ${member.percent.toFixed(1)}%`).join("; ")}.`
              : "",
        }))
      : [
          {
            id: "unavailable",
            value: "—",
            detail: " All context category shares are unavailable, not measured zero.",
          },
        ];
  const missing = projection?.segments
    .filter(({ id }) => unknown(id))
    .map(({ id }) => `${CATEGORY_LABELS[id]} · —`);
  const metadata = projection
    ? [
        "Estimated context composition.",
        capacityLabel && `Total model context capacity: ${capacityLabel} tokens.`,
        sample?.estimate?.partial && "Partial attribution.",
        projection.scaled && "Category estimates scaled to observed occupancy; Free unchanged.",
        projection.overflow && `Observed occupancy: ${projection.usedPercent.toFixed(1)}%.`,
        freshness && `${freshness}.`,
        missing?.length && `Unavailable attribution: ${missing.join("; ")}.`,
      ]
        .filter(Boolean)
        .join(" ")
    : sample?.state === "updating"
      ? "Unavailable · Updating"
      : "Unavailable";
  const descriptions = legend.map(({ id, value, detail }) => ({
    id,
    text: `${CATEGORY_LABELS[id]} · ${value}${detail}`,
  }));
  const anchor = active?.anchor.getBoundingClientRect();
  const position: CSSProperties | undefined = anchor
    ? {
        left: Math.max(8, Math.min(anchor.left, window.innerWidth - 288)),
        ...(anchor.bottom + 100 < window.innerHeight
          ? { top: anchor.bottom + 6 }
          : { bottom: window.innerHeight - anchor.top + 6 }),
      }
    : undefined;
  return (
    <section
      className="cockpit-context-composition"
      aria-label="Context composition"
      aria-describedby={`${descriptionId}-metadata`}
    >
      <span id={`${descriptionId}-metadata`} hidden>
        {metadata}
      </span>
      {status && (
        <header>
          <span aria-label={`Context freshness: ${status}`}>{status}</span>
        </header>
      )}
      <div className="cockpit-context-composition-body">
        <div className="cockpit-context-chart" aria-hidden="true">
          <svg className="cockpit-context-treemap" viewBox="0 0 120 100">
            {projection ? (
              layoutContextTreemap(grouped.layout, 120, 100)
                .filter(({ id }) => id !== "omitted")
                .map((tile) => (
                  <rect
                    key={tile.id}
                    data-category={tile.id}
                    data-context-disclosure={tile.id}
                    {...trigger}
                    x={tile.x}
                    y={tile.y}
                    width={tile.width}
                    height={tile.height}
                    fill={COLORS[tile.id as ContextDisplayId]}
                  />
                ))
            ) : (
              <rect className="cockpit-context-placeholder" width="120" height="100" />
            )}
          </svg>
          {capacityLabel && <span className="cockpit-context-capacity">{capacityLabel}</span>}
        </div>
        <dl
          aria-label={
            projection?.overflow
              ? "Clamped shares of occupied total (over capacity)"
              : "Estimated shares of total model capacity"
          }
        >
          {legend.map(({ id, value }) => (
            <div
              key={id}
              tabIndex={0}
              data-context-disclosure={id}
              aria-describedby={`${descriptionId}-${id}`}
              {...trigger}
              style={{ "--context-color": COLORS[id] } as CSSProperties}
            >
              <dt>{CATEGORY_LABELS[id]}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {(projection?.overflow || reasons.includes("unsupported-system-reset")) && (
        <span className="cockpit-context-exception">
          {[
            projection?.overflow && "Over capacity · chart clamped",
            reasons.includes("unsupported-system-reset") && "Loadout unavailable",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      {createPortal(
        descriptions.map(({ id, text }) => (
          <span
            key={id}
            id={`${descriptionId}-${id}`}
            role="tooltip"
            hidden={active?.id !== id}
            className="cockpit-context-tooltip"
            style={position}
            onMouseEnter={cancelClose}
            onMouseLeave={dismiss}
          >
            {text}
          </span>
        )),
        document.body,
      )}
    </section>
  );
}
