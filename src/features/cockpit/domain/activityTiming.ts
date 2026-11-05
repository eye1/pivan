import { validTimingTotals, type PiTimingTotals } from "../../../shared/piSessionTiming";
import { timingBreakdown, type TimingComponents } from "./timingBreakdown";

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

export function activityTiming(raw: PiTimingTotals | null, total: unknown) {
  const valid = raw && validTimingTotals(raw);
  const split = valid ? raw.split : undefined;
  const totals: TimingComponents | null = valid
    ? {
        wait: raw.wait + (split?.thinking ?? 0),
        stream: split?.text ?? 0,
        tool: raw.tool + (split?.arguments ?? 0),
        idle: raw.idle,
      }
    : raw
      ? { wait: NaN, stream: NaN, tool: NaN, idle: NaN }
      : null;
  const partial = !split || split.thinking + split.text + split.arguments < raw!.stream;
  return {
    totals,
    partial,
    messagesUnavailable: !split,
    unknown: timingBreakdown(totals, total).unknown,
  };
}
