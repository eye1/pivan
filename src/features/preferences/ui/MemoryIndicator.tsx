import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { observeJob } from "../../../lib/schedulerObservations";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  formatMeasurementAge,
  pruneMemoryDisplay,
} from "../../../shared/diagnostics/memoryDisplay";
import { MEMORY_TREND_CONSTANTS, formatMemoryKb } from "../../../shared/diagnostics/memoryTrend";
import { getMemorySnapshot } from "../../../services/workspace";
import type { PiMemoryUnavailableReason } from "../../../shared/diagnostics";
import { startPresentationInterval } from "../../../shared/rendering/presentationActivity";
import { MemoryDetailsDialog } from "./MemoryDetailsDialog";
import { MemoryHistoryChart } from "./MemoryHistoryChart";

const PI_UNAVAILABLE_COPY: Record<PiMemoryUnavailableReason, string> = {
  "process-limit": "too many processes",
  "process-table": "process list unreadable",
  "app-identity": "app identity not verified",
  overflow: "value too large",
};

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
    const stopClock = startPresentationInterval(() => {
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
      stopClock();
    };
  }, []);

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
  const pi = memory.piMemory?.status === "available" ? memory.piMemory : null;
  const piReason = memory.piMemory?.status === "unavailable" ? memory.piMemory.reason : null;
  const piAge = pi ? Math.max(0, now - pi.measuredAtMs) : 0;
  const piStale = piAge > MEMORY_TREND_CONSTANTS.pollMs;
  const piValue = pi
    ? `${formatPart(pi.totalKb)}${memory.pending ? "; collection pending" : piStale ? "; stale" : ""}`
    : memory.settled
      ? "unavailable"
      : "loading";
  const piQualification = [
    piReason ? PI_UNAVAILABLE_COPY[piReason] : null,
    pi?.scope === "pi-only" ? "not included in total; tools excluded" : "not included in total",
    pi && pi.skippedCount > 0 ? `${pi.skippedCount} skipped` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const piText = `CLI processes ${piValue} · ${piQualification}`;
  const title = `${metricText}\nBackend ${backend}\nFrontend ${frontend}\n${piText}`;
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
        <MemoryHistoryChart
          samples={stale ? [] : memory.trend.samples}
          reloads={memory.reloads}
          now={now}
        />
      </span>
    </MemoryDetailsPresentation>
  );
}
