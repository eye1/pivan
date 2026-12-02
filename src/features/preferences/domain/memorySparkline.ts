import {
  MEMORY_TREND_CONSTANTS,
  type MemoryTrendState,
} from "../../../shared/diagnostics/memoryTrend";

type Reload = { sequence: number; atMs: number };

export type MemoryHistoryChartModel = {
  start: number;
  end: number;
  points: [number, number][];
  backend: [number, number | null][];
  frontend: [number, number | null][];
  legacy: [number, number | null][];
  latest: [number, number];
  yMin: number;
  yMax: number;
  yInterval: number;
  unit: "MB" | "GB";
  xTicks: { at: number; label: string }[];
  reloads: Reload[];
};

const MB_PER_GB = 1024;
const MINUTE_MS = 60_000;
const X_STEPS_MS = [
  10_000,
  30_000,
  MINUTE_MS,
  2 * MINUTE_MS,
  5 * MINUTE_MS,
  10 * MINUTE_MS,
  15 * MINUTE_MS,
  30 * MINUTE_MS,
  60 * MINUTE_MS,
];
const MAX_X_INTERVALS = 6;
const MAX_Y_INTERVALS = 4;

export function timeLabel(ageMs: number): string {
  if (ageMs === 0) return "now";
  const seconds = Math.max(1, Math.round(ageMs / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m ago` : `${hours}h ago`;
}

export function formatMemoryMb(mb: number, unit: "MB" | "GB"): string {
  return unit === "GB"
    ? `${Number((mb / MB_PER_GB).toFixed(2))} GB`
    : `${Number(mb.toFixed(1))} MB`;
}

type YScale = { min: number; max: number; interval: number };

function niceScale(low: number, high: number, minRange: number, minInterval: number): YScale {
  const range = Math.max(high - low, minRange, high * 0.1);
  const midpoint = low + (high - low) / 2;
  const lowerBound = Math.max(0, midpoint - range / 2);
  const upperBound = Math.max(midpoint + range / 2, lowerBound + range);
  const base = Math.max(minInterval, 10 ** Math.floor(Math.log10(range / MAX_Y_INTERVALS)));
  for (let exponent = 0; ; exponent++) {
    for (const mantissa of [1, 2, 5]) {
      const interval = mantissa * base * 10 ** exponent;
      const first = Math.floor(lowerBound / interval + 1e-9);
      const last = Math.ceil(upperBound / interval - 1e-9);
      if (last - first <= MAX_Y_INTERVALS) {
        const steps = Math.max(2, last - first);
        const exact = (count: number) => Number((count * interval).toPrecision(12));
        return { min: exact(first), max: exact(first + steps), interval };
      }
    }
  }
}

function timeTicks(start: number, end: number): { at: number; label: string }[] {
  const step = X_STEPS_MS.find((candidate) => (end - start) / candidate <= MAX_X_INTERVALS);
  if (!step) return [];
  const ticks = [];
  for (let at = end; at >= start; at -= step) ticks.unshift({ at, label: timeLabel(end - at) });
  return ticks;
}

export function memoryHistoryChartModel(
  samples: Readonly<MemoryTrendState["samples"]>,
  now: number,
  reloads: ReadonlyArray<Reload> = [],
): MemoryHistoryChartModel | null {
  const windowStart = Math.max(0, now - MEMORY_TREND_CONSTANTS.historyWindowMs);
  const valid = samples
    .filter(
      ({ valueKb, collectedAtMs }) =>
        Number.isFinite(now) &&
        Number.isFinite(valueKb) &&
        valueKb > 0 &&
        Number.isFinite(collectedAtMs) &&
        collectedAtMs >= windowStart &&
        collectedAtMs <= now,
    )
    .sort((a, b) => a.collectedAtMs - b.collectedAtMs);
  if (valid.length === 0) return null;

  const points = valid.map(({ valueKb, collectedAtMs }): [number, number] => [
    collectedAtMs,
    valueKb / 1024,
  ]);
  const values = points.map(([, mb]) => mb);
  const high = Math.max(...values);
  const backend = valid.map(({ collectedAtMs, backendKb }): [number, number | null] => [
    collectedAtMs,
    backendKb === undefined ? null : backendKb / 1024,
  ]);
  const frontend = valid.map(({ collectedAtMs, frontendKb }): [number, number | null] => [
    collectedAtMs,
    frontendKb === undefined ? null : frontendKb / 1024,
  ]);
  const legacy = valid.map(({ collectedAtMs, valueKb, backendKb }): [number, number | null] => [
    collectedAtMs,
    backendKb === undefined ? valueKb / 1024 : null,
  ]);
  let unit: "MB" | "GB" = "MB";
  let scale = niceScale(0, high, 32, 1);
  if (scale.max >= MB_PER_GB) {
    unit = "GB";
    const gb = niceScale(0, high / MB_PER_GB, 32 / MB_PER_GB, 0.01);
    scale = { min: gb.min * MB_PER_GB, max: gb.max * MB_PER_GB, interval: gb.interval * MB_PER_GB };
  }
  const events = reloads
    .filter(
      ({ sequence, atMs }) =>
        Number.isSafeInteger(sequence) &&
        sequence > 0 &&
        Number.isSafeInteger(atMs) &&
        atMs >= windowStart &&
        atMs <= now,
    )
    .slice(-2048);
  const start = Math.max(
    now - MEMORY_TREND_CONSTANTS.historyWindowMs,
    Math.min(points[0][0], ...events.map(({ atMs }) => atMs), now - MINUTE_MS),
  );

  return {
    start,
    end: now,
    points,
    backend,
    frontend,
    legacy,
    latest: points[points.length - 1],
    yMin: scale.min,
    yMax: scale.max,
    yInterval: scale.interval,
    unit,
    xTicks: timeTicks(start, now),
    reloads: events,
  };
}
