import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatSessionElapsedMs, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import { validTimingMs, type TimingComponents } from "../domain/timingBreakdown";
import { timingDisplay, TIMING_DISPLAY_MIN_MS } from "../domain/timingDisplay";

const components = [
  {
    key: "wait",
    colorClass: "cockpit-timing-wait",
    label: "Model wait",
    hint: "Known model waits and observed thinking, including retries and compaction.",
  },
  {
    key: "stream",
    colorClass: "cockpit-timing-stream",
    label: "Model stream",
    hint: "Observed output excluding supported thinking; older unsplit coverage may remain.",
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
    label: "Operator wait",
    hint: "Completed connected operator waits only.",
  },
  {
    key: "unknown",
    colorClass: "cockpit-timing-unknown",
    label: "Unknown",
    hint: "Session activity Total not covered by known timing; not measured work.",
  },
] as const;
const chartBasis =
  "Slices show relative shares of known categories plus the derived Unknown remainder. Categories below 2 seconds are omitted; remaining durations are normalized to their displayed sum, not reported Total.";

export function CockpitTimingBreakdown({
  totals,
  elapsed,
  comparison,
  identity,
  onInteractionChange,
  activity = false,
  partial = false,
  messagesUnavailable = false,
  heading,
  legendPercentages = true,
}: {
  legendPercentages?: boolean;
  heading?: string;
  activity?: boolean;
  partial?: boolean;
  messagesUnavailable?: boolean;
  totals: TimingComponents | null;
  elapsed?: PiSessionElapsed | null;
  comparison?: { available: boolean; mismatch: string | null };
  identity?: string;
  onInteractionChange?: (active: boolean) => void;
}) {
  const descriptionId = useId();
  const { shares, mismatch: rawMismatch, unknown } = timingDisplay(totals, elapsed?.ms);
  const mismatch = comparison === undefined ? rawMismatch : comparison.mismatch;
  const displayed = { ...totals, unknown };
  const rows = components.map((component, index) => {
    const duration = displayed[component.key];
    const share = shares?.[index];
    const percent =
      share !== undefined
        ? share > 0 && share < 0.0005
          ? "<0.1"
          : (share * 100).toFixed(1)
        : null;
    const durationLabel =
      activity && component.key === "stream" && messagesUnavailable
        ? "—"
        : validTimingMs(duration)
          ? formatSessionElapsedMs(duration)
          : "—";
    const value =
      durationLabel !== "—" && percent !== null ? `${durationLabel} (${percent}%)` : durationLabel;
    const meaning = activity
      ? {
          wait: {
            label: "Thinking / model wait",
            hint: "Observed thinking and known model waits, including retries and compaction.",
          },
          stream: {
            label: "Messages",
            hint: "Observed assistant text generation only; older unsplit output is Unknown.",
          },
          tool: {
            label: "Tools",
            hint: "Tool-argument generation plus the exclusive union of confirmed execution.",
          },
          idle: { label: component.label, hint: component.hint },
          unknown: { label: component.label, hint: component.hint },
        }[component.key]
      : component;
    return { ...component, ...meaning, duration, share, value, durationLabel };
  });
  const legend = rows.filter(
    ({ key, duration }) =>
      (activity && key === "stream" && messagesUnavailable) ||
      !validTimingMs(duration) ||
      duration >= TIMING_DISPLAY_MIN_MS,
  );
  const [disclosure, setDisclosure] = useState<{
    key: string;
    anchor: Element;
    identity: string | undefined;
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
  // Numeric changes update the same disclosure. Removal/identity changes discard it.
  const eligible =
    disclosure?.identity === identity &&
    legend.some(({ key, duration }) => key === disclosure?.key && validTimingMs(duration));
  if (disclosure && !eligible) setDisclosure(null);
  const active = eligible ? disclosure : null;
  const interacting = Boolean(active);
  useEffect(() => {
    if (!active?.anchor.parentElement) return;
    const observer = new MutationObserver(() => {
      if (!active.anchor.isConnected) setDisclosure(null);
    });
    observer.observe(active.anchor.parentElement, { childList: true });
    return () => observer.disconnect();
  }, [active]);
  useEffect(() => {
    onInteractionChange?.(interacting);
  }, [interacting, onInteractionChange]);
  useEffect(() => {
    if (!active) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDisclosure(null);
    };
    const close = () => setDisclosure(null);
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", escape);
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
    setDisclosure({ key: anchor.getAttribute("data-timing-category")!, anchor, identity });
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
  const anchor = active?.anchor.getBoundingClientRect();
  const position = anchor
    ? {
        left: Math.max(8, Math.min(anchor.left, window.innerWidth - 288)),
        ...(anchor.bottom + 100 < window.innerHeight
          ? { top: anchor.bottom + 6 }
          : { bottom: window.innerHeight - anchor.top + 6 }),
      }
    : undefined;
  const slices = rows.filter(({ share }) => share !== undefined && share > 0);
  const geometry = slices.map((row, index) => {
    const start = slices.slice(0, index).reduce((sum, slice) => sum + slice.share!, 0);
    return { ...row, start, end: start + row.share! };
  });
  const point = (fraction: number, radius = 44) => {
    const angle = fraction * Math.PI * 2 - Math.PI / 2;
    return { x: 50 + radius * Math.cos(angle), y: 50 + radius * Math.sin(angle) };
  };
  return (
    <section
      className="cockpit-timing"
      aria-label={activity ? "Activity timing breakdown" : "Timing breakdown"}
    >
      {heading && <p className="cockpit-timing-heading">{heading}</p>}
      <div className="cockpit-timing-chart" tabIndex={0} aria-describedby={descriptionId}>
        <span id={descriptionId} className="cockpit-timing-description">
          {chartBasis} {shares ? "" : "No valid positive breakdown to draw."}
          {partial
            ? " Partial coverage: unsplit output cannot be separated into thinking, messages and arguments."
            : ""}
          {comparison?.available === false
            ? " Discrepancy comparison unavailable: no common activity cutoff for this timing sample."
            : ""}
        </span>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="cockpit-timing-track" cx="50" cy="50" r="44" />
          {geometry.map(({ key, colorClass, share, start, end }) => {
            const from = point(start);
            const to = point(end);
            const props = {
              className: `cockpit-timing-slice ${colorClass}`,
              "data-timing-category": key,
              ...trigger,
            };
            return share === 1 ? (
              <circle key={key} {...props} cx="50" cy="50" r="44" />
            ) : (
              <path
                key={key}
                {...props}
                d={`M ${from.x} ${from.y} A 44 44 0 ${share! > 0.5 ? 1 : 0} 1 ${to.x} ${to.y}`}
              />
            );
          })}
          {geometry.length > 1 &&
            geometry.map(({ key, start, share }, index) => {
              const from = point(start, 39.5);
              const to = point(start, 48.5);
              const previous = geometry[(index + geometry.length - 1) % geometry.length].share!;
              // Bound each separator by both neighboring arcs so tiny slices are not erased.
              const width = Math.min(0.65, (Math.min(share!, previous) * 2 * Math.PI * 44) / 4);
              return (
                <line
                  key={key}
                  className="cockpit-timing-boundary"
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  strokeWidth={width}
                />
              );
            })}
        </svg>
        <dl className="cockpit-timing-total">
          <div
            title="Complete applicable session activity span, from first to last credible activity; not measured work."
            tabIndex={0}
          >
            <dt>Total</dt>
            <dd>{validTimingMs(elapsed?.ms) ? elapsed?.label : "—"}</dd>
          </div>
        </dl>
      </div>
      <dl className="cockpit-timing-legend">
        {legend.map(({ key, colorClass, label, value, durationLabel }) => (
          <div
            key={key}
            tabIndex={0}
            data-timing-category={key}
            aria-describedby={`${descriptionId}-${key}`}
            {...trigger}
          >
            <dt>
              <span aria-hidden="true" className={`cockpit-timing-key ${colorClass}`} />
              {label}
            </dt>
            <dd>{legendPercentages ? value : durationLabel}</dd>
          </div>
        ))}
      </dl>
      {createPortal(
        legend.map(({ key, label, value, hint }) => (
          <span
            key={key}
            id={`${descriptionId}-${key}`}
            role="tooltip"
            hidden={active?.key !== key}
            className="cockpit-timing-tooltip"
            style={position}
            onMouseEnter={cancelClose}
            onMouseLeave={dismiss}
          >
            {label} · {value}. {hint}
          </span>
        )),
        document.body,
      )}
      {partial && <p className="cockpit-timing-coverage">Partial coverage · some output unsplit</p>}
      {/* Keep the compact note row mounted so live discrepancies do not move adjacent widgets. */}
      <p className="cockpit-timing-note" aria-hidden={mismatch ? undefined : true}>
        {mismatch}
      </p>
    </section>
  );
}
