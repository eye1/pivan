import { useEffect, useState } from "react";
import { memorySparklinePoints } from "../lib/memorySparkline";
import {
  MEMORY_TREND_CONSTANTS,
  classifyMemoryTrend,
  emptyMemoryTrendState,
  formatMemoryKb,
  recordMemoryObservation,
  type MemoryTrendResult,
  type MemoryTrendState,
} from "../lib/memoryTrend";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";
import { CopyableStatusTooltip } from "./CopyableStatusTooltip";

function primaryFootprintStatus(snapshot: MemorySnapshot): string {
  return snapshot.primaryFootprintStatus ?? snapshot.footprintStatus;
}

function primaryFootprintKb(snapshot: MemorySnapshot): number | null {
  if (primaryFootprintStatus(snapshot) !== "available") return null;
  const appKb = snapshot.appFootprintKb ?? 0;
  const frontendKb = snapshot.webContentFootprint.totalKb;
  const totalKb = appKb + frontendKb;
  return totalKb > 0 ? totalKb : null;
}

function hasPrimaryFootprint(snapshot: MemorySnapshot): boolean {
  return primaryFootprintKb(snapshot) !== null;
}

function accessibleLabel(snapshot: MemorySnapshot, trend: MemoryTrendResult): string {
  const primaryKb = primaryFootprintKb(snapshot);
  if (primaryKb === null) {
    return "Memory unknown, physical footprint unavailable; trend signal disabled.";
  }
  const meaning = {
    neutral: "no sustained growth signal",
    amber: "sustained growth",
    red: "strong sustained growth",
  }[trend.level];
  return `Memory ${formatMemoryKb(primaryKb)}, backend plus frontend physical footprint, trend ${trend.level}: ${meaning}.`;
}

function indicatorState(
  snapshot: MemorySnapshot | null,
  trend: MemoryTrendResult,
  failed: boolean,
) {
  if (!snapshot) return failed ? "unknown" : "loading";
  if (!hasPrimaryFootprint(snapshot)) return "unknown";
  return trend.level;
}

export function MemoryIndicator() {
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [trendState, setTrendState] = useState<MemoryTrendState>(emptyMemoryTrendState);
  const trend = classifyMemoryTrend(trendState);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const refresh = () => {
      void getMemorySnapshot()
        .then((next) => {
          if (cancelled) return;
          const primaryKb = primaryFootprintKb(next);
          const observedAtMs = Date.now();
          setTrendState((previous) =>
            recordMemoryObservation(previous, {
              metric: primaryKb !== null ? "footprint" : "rss",
              valueKb: primaryKb ?? next.totalRssKb,
              observedAtMs,
              sourceAgeMs: primaryKb !== null ? next.footprintAgeMs : null,
            }),
          );
          setSnapshot(next);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    };

    refresh();
    timer = window.setInterval(refresh, MEMORY_TREND_CONSTANTS.pollMs);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, []);

  const state = indicatorState(snapshot, trend, failed);
  const available = snapshot && hasPrimaryFootprint(snapshot);
  const backend = available ? formatMemoryKb(snapshot.appFootprintKb) : "—";
  const frontend = available ? formatMemoryKb(snapshot.webContentFootprint.totalKb) : "—";
  const title = `Backend ${backend}\nFrontend ${frontend}`;
  const points = memorySparklinePoints(trendState.samples);
  const latest = points[points.length - 1];
  const label = snapshot
    ? accessibleLabel(snapshot, trend)
    : failed
      ? "Memory unknown; snapshot unavailable"
      : "Loading memory snapshot";
  const compactPrimaryKb = snapshot ? primaryFootprintKb(snapshot) : null;
  const value = snapshot
    ? compactPrimaryKb === null
      ? "?"
      : formatMemoryKb(compactPrimaryKb)
    : failed
      ? "?"
      : "—";

  return (
    <CopyableStatusTooltip
      tooltip={title}
      copyLabel="Copy values"
      surfaceClassName="memory-details-surface"
      content={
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
      }
    >
      <span
        className={`memory-indicator memory-indicator--${state}`}
        data-memory-state={state}
        aria-label={label}
        aria-live="polite"
      >
        <svg className="memory-sparkline" viewBox="0 0 42 20" aria-hidden="true" focusable="false">
          {points.length > 1 && (
            <polyline points={points.map(({ x, y }) => `${x},${y}`).join(" ")} />
          )}
          {latest && <circle cx={latest.x} cy={latest.y} r="1.8" />}
        </svg>
        {value}
      </span>
    </CopyableStatusTooltip>
  );
}
