import { validTimingTotals, type PiTimingTotals } from "../../../shared/piSessionTiming";

/** Pure projections of one raw exclusive snapshot. Never infer legacy stream subtypes. */
export function correctedTiming(raw: PiTimingTotals | null) {
  if (!raw) return { totals: null, partial: true };
  if (!validTimingTotals(raw))
    return { totals: { wait: NaN, stream: NaN, tool: NaN, idle: NaN }, partial: true };
  const thinking = raw.split?.thinking ?? 0;
  return {
    totals: { ...raw, wait: raw.wait + thinking, stream: raw.stream - thinking },
    partial: !raw.split || raw.split.thinking + raw.split.text + raw.split.arguments < raw.stream,
  };
}
