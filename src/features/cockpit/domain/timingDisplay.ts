import { timingBreakdown, validTimingMs, type TimingComponents } from "./timingBreakdown";

export const TIMING_DISPLAY_MIN_MS = 2000;

/** Filter presentation only, after the full accounting and geometry safety checks. */
export function timingDisplay(totals: TimingComponents | null, total: unknown) {
  const breakdown = timingBreakdown(totals, total);
  const durations = [totals?.wait, totals?.stream, totals?.tool, totals?.idle, breakdown.unknown];
  const visible = durations.map((ms) =>
    validTimingMs(ms) && ms >= TIMING_DISPLAY_MIN_MS ? ms : 0,
  );
  const sum = visible.reduce((result, ms) => result + ms, 0);
  return {
    ...breakdown,
    shares:
      breakdown.shares && validTimingMs(sum) && sum > 0 ? visible.map((ms) => ms / sum) : null,
  };
}
