import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { observeJob } from "../../../lib/schedulerObservations";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  formatMeasurementAge,
  pruneMemoryDisplay,
} from "../../../shared/diagnostics/memoryDisplay";
import { memoryHistoryChart } from "../domain/memorySparkline";
import { MEMORY_TREND_CONSTANTS, formatMemoryKb } from "../../../shared/diagnostics/memoryTrend";
import { getMemorySnapshot } from "../../../services/workspace";
import { MemoryDetailsDialog } from "./MemoryDetailsDialog";

function MemoryDetailsPresentation({
  children,
  title,
  value,
  state,
  stateClass,
  stale,
  age,
}: {
  children: ReactNode;
  title: string;
  value: string;
  state: string;
  stateClass: string;
  stale: boolean;
  age: string;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        className={`memory-indicator ${stateClass}`}
        data-memory-state={state}
        aria-label={`Memory ${value}. ${title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        ref={opener}
        onClick={() => setOpen(true)}
      >
        {value}
        {stale && <span className="memory-stale-label">stale {age}</span>}
      </button>
      {open && (
        <MemoryDetailsDialog id={id} copyText={title} opener={opener} onClose={close}>
          {children}
        </MemoryDetailsDialog>
      )}
    </>
  );
}

export function MemoryIndicator({ visible = true }: { visible?: boolean }) {
  const [memory, setMemory] = useState(emptyMemoryDisplayState);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let cancelled = false;
    const observer = observeJob("memory", null, "app");
    let timer: number | null = null;
    const clock = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      setMemory((previous) => pruneMemoryDisplay(previous, time));
    }, 1000);
    const refresh = async () => {
      const attempt = observer.start();
      setMemory((previous) => ({ ...previous, pending: true }));
      try {
        const snapshot = await getMemorySnapshot();
        const accepted = acceptMemoryAttempt(emptyMemoryDisplayState(), snapshot, Date.now());
        observer.finish(
          attempt,
          cancelled ? "cancelled" : accepted.failure ? "unavailable" : "success",
        );
        if (!cancelled) {
          setMemory((previous) => acceptMemoryAttempt(previous, snapshot, Date.now()));
        }
      } catch {
        observer.finish(attempt, cancelled ? "cancelled" : "failure");
        if (!cancelled) setMemory((previous) => acceptMemoryAttempt(previous, null, Date.now()));
      } finally {
        if (!cancelled) {
          setNow(Date.now());
          timer = window.setTimeout(refresh, MEMORY_TREND_CONSTANTS.pollMs);
        }
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      observer.dispose();
      if (timer !== null) window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, []);

  // Hide only the presentation child (including any open modal), never the collector.
  if (!visible) return null;

  const display = memory.lastGood?.display;
  const ageMs = memory.lastGood ? Math.max(0, now - memory.lastGood.measuredAtMs) : 0;
  const stale = Boolean(
    display &&
    (memory.failure ||
      memory.pending ||
      ageMs > MEMORY_TREND_CONSTANTS.pollMs + MEMORY_TREND_CONSTANTS.footprintCacheMs),
  );
  const loading = !memory.settled && !display;
  const state = display ? (stale ? "stale" : "neutral") : loading ? "loading" : "unknown";
  const stateClass = {
    stale: "memory-indicator--stale",
    loading: "memory-indicator--loading",
    unknown: "memory-indicator--unknown",
    neutral: "memory-indicator--neutral",
  }[state];
  const formatPart = (kb: number | undefined) => (kb === 0 ? "0M" : formatMemoryKb(kb));
  const backend = formatPart(display?.backendKb);
  const frontend = formatPart(display?.frontendKb);
  const age = formatMeasurementAge(ageMs);
  const metricText = display
    ? stale
      ? `Stale physical footprint — measured ${age} ago; ${memory.failure ?? (memory.pending ? "collection pending" : "awaiting a fresh sample")}.`
      : `Physical footprint — measured ${age} ago.`
    : loading
      ? "Loading memory snapshot"
      : `Memory unknown; ${memory.failure ?? "verified footprint unavailable"}.`;
  const pi = memory.piMemory;
  const piAge = pi?.measuredAtMs == null ? 0 : Math.max(0, now - pi.measuredAtMs);
  const piStale = memory.pending || piAge > MEMORY_TREND_CONSTANTS.pollMs;
  const piValue = pi
    ? `${formatPart(pi.totalKb ?? undefined)}${piStale ? (memory.pending ? "; collection pending" : "; stale") : ""}`
    : memory.settled
      ? "unavailable"
      : "loading";
  const piQualification = `not included in total${pi?.scope === "pi-only" ? "; tools excluded" : ""}`;
  const piText = `CLI processes ${piValue} · ${piQualification}`;
  const title = `${metricText}\nBackend ${backend}\nFrontend ${frontend}\n${piText}`;
  const chart = memoryHistoryChart(stale ? [] : memory.trend.samples, now, memory.reloads);
  const points = chart?.points ?? [];
  const latest = points[points.length - 1];
  const value = display ? formatMemoryKb(display.totalKb) : loading ? "—" : "?";

  return (
    <MemoryDetailsPresentation
      title={title}
      value={value}
      state={state}
      stateClass={stateClass}
      stale={stale}
      age={age}
    >
      <span className="memory-details">
        <span className="memory-details-caption">{metricText}</span>
        <span className="memory-breakdown">
          <span className="memory-metric memory-metric--backend">
            <span className="memory-metric-label">Backend</span>
            <strong className="memory-metric-value">{backend}</strong>
          </span>
          <span className="memory-metric memory-metric--frontend">
            <span className="memory-metric-label">Frontend</span>
            <strong className="memory-metric-value">{frontend}</strong>
          </span>
          <span className="memory-metric memory-metric--cli">
            <span className="memory-metric-label">CLI processes</span>
            <strong className="memory-metric-value">{piValue}</strong>
            <span className="memory-metric-qualification">{piQualification}</span>
          </span>
        </span>
        <svg
          className="memory-sparkline"
          viewBox="0 0 300 130"
          role="img"
          aria-label="Physical footprint history; time ago and memory in MB or GB; dashed vertical lines mark UI reloads"
          focusable="false"
        >
          {chart && (
            <>
              {chart.reloads.map(({ sequence, x, atMs }) => (
                <line
                  key={sequence}
                  className="memory-reload-marker"
                  x1={x}
                  x2={x}
                  y1={chart.plot.top}
                  y2={chart.plot.bottom}
                >
                  <title>{`UI reload ${sequence} — ${new Date(atMs).toLocaleTimeString()}`}</title>
                </line>
              ))}
              {chart.yTicks.map(({ y, label }) => (
                <g key={label}>
                  <line x1={chart.plot.left} x2={chart.plot.right} y1={y} y2={y} />
                  <text x={chart.plot.left - 8} y={y} textAnchor="end" dominantBaseline="middle">
                    {label}
                  </text>
                </g>
              ))}
              {chart.xTicks.map(({ x, label }, index) => (
                <text
                  key={index}
                  x={x}
                  y="122"
                  textAnchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}
                >
                  {label}
                </text>
              ))}
            </>
          )}
          {points.length > 1 && (
            <polyline points={points.map(({ x, y }) => `${x},${y}`).join(" ")} />
          )}
          {latest && <circle cx={latest.x} cy={latest.y} r="2.5" />}
        </svg>
      </span>
    </MemoryDetailsPresentation>
  );
}
