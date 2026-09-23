import type { MemoryTrendState } from "../../../shared/diagnostics/memoryTrend";

/** Relative footprint history in a 42 × 20 viewport, not a RAM capacity gauge. */
export function memorySparklinePoints(samples: Readonly<MemoryTrendState["samples"]>) {
  const valid = samples.filter(
    ({ valueKb, collectedAtMs }) =>
      Number.isFinite(valueKb) && valueKb > 0 && Number.isFinite(collectedAtMs),
  );
  if (valid.length === 0) return [];

  const values = valid.map(({ valueKb }) => valueKb);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Keep tiny fluctuations visually quiet; flat values sit at the midpoint.
  const range = Math.max(high - low, 32 * 1024, high * 0.1);
  const midpoint = low + (high - low) / 2;
  const firstTime = valid[0].collectedAtMs;
  const duration = valid[valid.length - 1].collectedAtMs - firstTime;

  return valid.map(({ valueKb, collectedAtMs }) => ({
    x: duration > 0 ? 2 + ((collectedAtMs - firstTime) / duration) * 38 : 40,
    y: 10 - ((valueKb - midpoint) / range) * 14,
  }));
}
