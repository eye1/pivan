import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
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
  images: "attachments",
  unattributed: "Unattributed",
  empty: "Free",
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
    ? sample?.state === "stale"
      ? null
      : sample?.state === "unavailable"
        ? "Read unavailable"
        : freshness
    : sample?.state === "updating"
      ? "Unavailable · Updating"
      : "Unavailable";
  const segments =
    projection?.segments ??
    Object.keys(CATEGORY_LABELS).map((id) => ({ id: id as ContextSegmentId, percent: 0 }));
  const displayValue = (id: ContextSegmentId) => {
    const percent = projection?.segments.find((segment) => segment.id === id)?.percent;
    return percent !== undefined && !unknown(id) ? `${percent.toFixed(1)}%` : "—";
  };
  const legend = segments
    .map((segment, index) => ({ ...segment, index, known: !!projection && !unknown(segment.id) }))
    .filter(({ known, percent }) => !known || percent > 0)
    .sort((a, b) => {
      if (a.known !== b.known) return a.known ? -1 : 1;
      return (a.known ? b.percent - a.percent : 0) || a.index - b.index;
    });
  const metadata = projection
    ? [
        "Estimated context composition.",
        sample?.estimate?.partial && "Partial attribution.",
        projection.scaled && "Category estimates scaled to observed occupancy; Free unchanged.",
        projection.overflow && `Observed occupancy: ${projection.usedPercent.toFixed(1)}%.`,
        freshness && `${freshness}.`,
      ]
        .filter(Boolean)
        .join(" ")
    : (status ?? "Unavailable");
  const descriptions = segments.map(({ id }) => ({
    id,
    text: `${CATEGORY_LABELS[id]} · ${displayValue(id)}`,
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
        <svg className="cockpit-context-treemap" viewBox="0 0 120 100" aria-hidden="true">
          {projection ? (
            layoutContextTreemap(projection.segments, 120, 100).map((tile) => (
              <rect
                key={tile.id}
                data-category={tile.id}
                data-context-disclosure={tile.id}
                {...trigger}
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
          {legend.map(({ id }) => (
            <div
              key={id}
              tabIndex={0}
              data-context-disclosure={id}
              aria-describedby={`${descriptionId}-${id}`}
              {...trigger}
              style={{ "--context-color": COLORS[id] } as CSSProperties}
            >
              <dt>{CATEGORY_LABELS[id]}</dt>
              <dd>{displayValue(id)}</dd>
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
