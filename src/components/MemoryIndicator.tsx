import { useEffect, useState } from "react";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  formatMeasurementAge,
} from "../lib/memoryDisplay";
import { memorySparklinePoints } from "../lib/memorySparkline";
import {
  MEMORY_TREND_CONSTANTS,
  classifyMemoryTrend,
  emptyMemoryTrendState,
  formatMemoryKb,
} from "../lib/memoryTrend";
import { getMemorySnapshot } from "../services/workspace";
import { CopyableStatusTooltip } from "./CopyableStatusTooltip";

export function MemoryIndicator() {
  const [memory, setMemory] = useState(emptyMemoryDisplayState);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const refresh = async () => {
      setMemory((previous) => ({ ...previous, pending: true }));
      try {
        const snapshot = await getMemorySnapshot();
        if (!cancelled)
          setMemory((previous) => acceptMemoryAttempt(previous, snapshot, Date.now()));
      } catch {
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
      if (timer !== null) window.clearTimeout(timer);
      window.clearInterval(clock);
    };
  }, []);

  const display = memory.lastGood?.display;
  const ageMs = memory.lastGood ? Math.max(0, now - memory.lastGood.measuredAtMs) : 0;
  const stale = Boolean(
    display &&
    (memory.failure ||
      memory.pending ||
      ageMs > MEMORY_TREND_CONSTANTS.pollMs + MEMORY_TREND_CONSTANTS.footprintCacheMs),
  );
  const loading = !memory.settled && !display;
  const trend = classifyMemoryTrend(stale ? emptyMemoryTrendState() : memory.trend);
  const state = display ? (stale ? "stale" : trend.level) : loading ? "loading" : "unknown";
  const stateClass = {
    stale: "memory-indicator--stale",
    loading: "memory-indicator--loading",
    unknown: "memory-indicator--unknown",
    neutral: "memory-indicator--neutral",
    amber: "memory-indicator--amber",
    red: "memory-indicator--red",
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
  const measuredText = memory.lastGood
    ? `Measured at ${new Date(memory.lastGood.measuredAtMs).toISOString()}`
    : "No valid previous measurement.";
  const trendText =
    display && !stale
      ? `Footprint trend: ${trend.level}. ${trend.reason}`
      : "No current footprint trend; growth signal disabled.";
  const title = `${metricText}\n${measuredText}\nBackend ${backend}\nFrontend ${frontend}\n${trendText}`;
  const points = memorySparklinePoints(stale ? [] : memory.trend.samples);
  const latest = points[points.length - 1];
  const value = display ? formatMemoryKb(display.totalKb) : loading ? "—" : "?";

  return (
    <CopyableStatusTooltip
      tooltip={title}
      copyLabel="Copy values"
      surfaceClassName="memory-details-surface"
      content={
        <span className="memory-details">
          <span className="memory-details-caption">{metricText}</span>
          <span className="memory-details-caption">{measuredText}</span>
          <span className="memory-breakdown">
            <span className="memory-metric memory-metric--backend">
              <span className="memory-metric-label">Backend</span>
              <strong className="memory-metric-value">{backend}</strong>
            </span>
            <span className="memory-metric memory-metric--frontend">
              <span className="memory-metric-label">Frontend</span>
              <strong className="memory-metric-value">{frontend}</strong>
            </span>
          </span>
          <svg
            className={`memory-sparkline ${{ neutral: "", amber: "memory-sparkline--amber", red: "memory-sparkline--red" }[trend.level]}`}
            viewBox="0 0 42 20"
            aria-hidden="true"
            focusable="false"
          >
            {points.length > 1 && (
              <polyline points={points.map(({ x, y }) => `${x},${y}`).join(" ")} />
            )}
            {latest && <circle cx={latest.x} cy={latest.y} r="1.8" />}
          </svg>
          <span className="memory-details-caption">{trendText}</span>
        </span>
      }
    >
      <span
        className={`memory-indicator ${stateClass}`}
        data-memory-state={state}
        aria-label={`Memory ${value}. ${title}`}
      >
        {value}
        {stale && <span className="memory-stale-label">stale {age}</span>}
      </span>
    </CopyableStatusTooltip>
  );
}
