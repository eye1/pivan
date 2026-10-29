import {
  MEMORY_TREND_CONSTANTS,
  type MemoryTrendState,
} from "../../../shared/diagnostics/memoryTrend";

const PLOT = { left: 64, right: 286, top: 12, bottom: 100 } as const;

function timeLabel(ageMs: number): string {
  if (ageMs === 0) return "now";
  const seconds = Math.max(1, Math.round(ageMs / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m ago` : `${hours}h ago`;
}

/** One explicit-clock scale for both labelled axes and actual collection-time points. */
export function memoryHistoryChart(
  samples: Readonly<MemoryTrendState["samples"]>,
  now: number,
  reloads: ReadonlyArray<{ sequence: number; atMs: number }> = [],
) {
  const valid = samples
    .filter(
      ({ valueKb, collectedAtMs }) =>
        Number.isFinite(now) &&
        Number.isFinite(valueKb) &&
        valueKb > 0 &&
        Number.isFinite(collectedAtMs) &&
        collectedAtMs >= Math.max(0, now - MEMORY_TREND_CONSTANTS.historyWindowMs) &&
        collectedAtMs <= now,
    )
    .sort((a, b) => a.collectedAtMs - b.collectedAtMs);
  if (valid.length === 0) return null;

  const low = Math.min(...valid.map(({ valueKb }) => valueKb / 1024));
  const high = Math.max(...valid.map(({ valueKb }) => valueKb / 1024));
  // Quiet tiny fluctuations, with rounded, nonnegative scale endpoints (MB internally).
  const range = Math.max(high - low, 32, high * 0.1);
  const magnitude = 10 ** Math.floor(Math.log10(range / 2));
  const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= range / 2)! * magnitude;
  const midpoint = low + (high - low) / 2;
  const minMb = Math.max(0, Math.floor((midpoint - range / 2) / step) * step);
  const maxMb = Math.ceil(Math.max(minMb + range, midpoint + range / 2) / step) * step;
  const events = reloads
    .filter(
      ({ sequence, atMs }) =>
        Number.isSafeInteger(sequence) &&
        sequence > 0 &&
        Number.isSafeInteger(atMs) &&
        atMs >= Math.max(0, now - MEMORY_TREND_CONSTANTS.historyWindowMs) &&
        atMs <= now,
    )
    .slice(-2048);
  const start = Math.max(
    now - MEMORY_TREND_CONSTANTS.historyWindowMs,
    Math.min(valid[0].collectedAtMs, ...events.map(({ atMs }) => atMs), now - 60_000),
  );
  const x = (time: number) =>
    PLOT.left + ((time - start) / (now - start)) * (PLOT.right - PLOT.left);
  const y = (mb: number) =>
    PLOT.bottom - ((mb - minMb) / (maxMb - minMb)) * (PLOT.bottom - PLOT.top);
  const formatValue = (mb: number) =>
    maxMb >= 1024 ? `${Number((mb / 1024).toFixed(3))} GB` : `${Number(mb.toFixed(1))} MB`;

  return {
    plot: PLOT,
    reloads: events.map(({ sequence, atMs }) => ({ sequence, atMs, x: x(atMs) })),
    points: valid.map(({ valueKb, collectedAtMs }) => ({
      x: x(collectedAtMs),
      y: y(valueKb / 1024),
    })),
    xTicks: [start, start + (now - start) / 2, now].map((time) => ({
      x: x(time),
      label: timeLabel(now - time),
      time,
    })),
    yTicks: [minMb, maxMb].map((mb) => ({ y: y(mb), label: formatValue(mb), valueKb: mb * 1024 })),
  };
}
