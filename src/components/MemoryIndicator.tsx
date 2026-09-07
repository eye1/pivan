import { useEffect, useState } from "react";
import { selectMemoryDisplay } from "../lib/memoryDisplay";
import { memorySparklinePoints } from "../lib/memorySparkline";
import {
  MEMORY_TREND_CONSTANTS,
  classifyMemoryTrend,
  emptyMemoryTrendState,
  formatMemoryKb,
  recordMemoryObservation,
  type MemoryTrendState,
} from "../lib/memoryTrend";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";
import { CopyableStatusTooltip } from "./CopyableStatusTooltip";

export function MemoryIndicator() {
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [trendState, setTrendState] = useState<MemoryTrendState>(emptyMemoryTrendState);
  const trend = classifyMemoryTrend(trendState);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const refresh = async () => {
      try {
        const next = await getMemorySnapshot();
        if (cancelled) return;
        const display = selectMemoryDisplay(next);
        setTrendState((previous) =>
          recordMemoryObservation(previous, {
            metric: display?.metric ?? "rss",
            valueKb: display?.totalKb,
            observedAtMs: Date.now(),
            sourceAgeMs: display?.metric === "footprint" ? next.footprintAgeMs : null,
          }),
        );
        setSnapshot(next);
        setFailed(false);
      } catch {
        if (cancelled) return;
        // An old snapshot cannot supply a current footprint or fresh RSS fallback.
        setSnapshot(null);
        setTrendState(emptyMemoryTrendState());
        setFailed(true);
      } finally {
        // Schedule after completion: slow primary/helper collection cannot pile up polls.
        if (!cancelled) timer = window.setTimeout(refresh, MEMORY_TREND_CONSTANTS.pollMs);
      }
    };

    void refresh();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  const display = snapshot ? selectMemoryDisplay(snapshot) : null;
  const loading = !snapshot && !failed;
  const state = display
    ? display.metric === "rss"
      ? "rss"
      : trend.level
    : loading
      ? "loading"
      : "unknown";
  const backend = display
    ? display.backendKb === 0
      ? "0M"
      : formatMemoryKb(display.backendKb)
    : "—";
  const frontend = display
    ? display.frontendKb === 0
      ? "0M"
      : formatMemoryKb(display.frontendKb)
    : "—";
  const metricText =
    display?.metric === "footprint"
      ? "Physical footprint"
      : display?.metric === "rss"
        ? "RSS fallback — physical footprint unavailable; shared pages may be counted more than once."
        : loading
          ? "Loading memory snapshot"
          : "Memory unknown; snapshot or measurements unavailable";
  const trendText =
    display?.metric === "footprint"
      ? `Footprint trend: ${trend.level}. ${trend.reason}`
      : "No current footprint history; trend signal disabled.";
  const title = `${metricText}\nBackend ${backend}\nFrontend ${frontend}\n${trendText}`;
  const points = memorySparklinePoints(trendState.samples);
  const latest = points[points.length - 1];
  const value = display ? formatMemoryKb(display.totalKb) : loading ? "—" : "?";
  const label = display
    ? `Memory ${value}, backend plus frontend ${metricText.toLowerCase()}. ${trendText}`
    : metricText;

  return (
    <CopyableStatusTooltip
      tooltip={title}
      copyLabel="Copy values"
      surfaceClassName="memory-details-surface"
      content={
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
          </span>
          <svg
            className={`memory-sparkline ${
              { neutral: "", amber: "memory-sparkline--amber", red: "memory-sparkline--red" }[
                trend.level
              ]
            }`}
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
        className={`memory-indicator memory-indicator--${state}`}
        data-memory-state={state}
        aria-label={label}
        aria-live="polite"
      >
        {value}
        {display?.metric === "rss" && <span className="memory-rss-label">RSS</span>}
      </span>
    </CopyableStatusTooltip>
  );
}
