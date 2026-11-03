import { formatSessionElapsedMs } from "../../../shared/piSessionStatus";

export type TimingComponents = { wait: number; stream: number; tool: number; idle: number };

export const validTimingMs = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER;

/** Unknown is a retained-Total remainder, never another measured execution phase. */
export function timingBreakdown(components: TimingComponents | null | undefined, total: unknown) {
  const values = [components?.wait, components?.stream, components?.tool, components?.idle];
  const complete = values.every(validTimingMs);
  const sum = complete ? values.reduce<number>((result, value) => result + value!, 0) : NaN;
  const validSum = complete && validTimingMs(sum);
  const absent = components == null;
  const unknown =
    validTimingMs(total) && (validSum || absent) ? Math.max(0, total - (absent ? 0 : sum)) : null;
  const displayed = validSum
    ? [...(values as number[]), unknown ?? 0]
    : absent && unknown !== null
      ? [0, 0, 0, 0, unknown]
      : null;
  const displayedSum = displayed?.reduce((result, value) => result + value, 0) ?? NaN;
  const shares =
    displayed && validTimingMs(displayedSum) && displayedSum > 0
      ? displayed.map((value) => value / displayedSum)
      : null;
  const delta =
    displayed && validTimingMs(displayedSum) && validTimingMs(total) && total > 0
      ? Math.abs(displayedSum - total)
      : null;
  const fraction = delta !== null && validTimingMs(total) ? delta / total : NaN;
  const mismatch =
    delta !== null && delta >= 60_000 && Number.isFinite(fraction * 100) && fraction > 0.02
      ? `Timing breakdown differs from total by ${formatSessionElapsedMs(delta)} (${(fraction * 100).toFixed(1)}%).`
      : null;
  return { shares, mismatch, unknown };
}
