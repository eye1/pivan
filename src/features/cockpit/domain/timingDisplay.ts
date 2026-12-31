import {
  timingBreakdown,
  validTimingMs,
  type TimingComponents,
} from "../../../shared/piTimingBreakdown";

export const TIMING_DISPLAY_MIN_MS = 2000;

export function timingDisplay(totals: TimingComponents | null, total: unknown) {
  const breakdown = timingBreakdown(totals, total);
  const durations = [totals?.model, totals?.tool, totals?.idle, breakdown.unknown];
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
