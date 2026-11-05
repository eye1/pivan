import type { PiSessionActivityRange } from "../../../shared/piActivity";
import type { PiResponseMeasurement } from "../../../shared/piResponseMeasurement";
import { projectSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";
import { validActivityRange, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import { timingBreakdown } from "./timingBreakdown";

export interface TimingPresentationInput {
  timing?: PiSessionTiming | null;
  elapsed?: PiSessionElapsed | null;
  activityRange?: PiSessionActivityRange | null;
  identity?: string;
  boundary?: string;
  measurement?: PiResponseMeasurement | null;
}

/** Sequence and token receipts are deliberately not presentation boundaries. */
export function timingPresentationKey(input: TimingPresentationInput): string {
  const m = input.measurement;
  const s = m?.callStatistics?.summary;
  return JSON.stringify([
    input.identity,
    input.boundary,
    input.timing?.phase,
    input.timing?.streamSubtype,
    input.timing?.boundaryAt,
    input.timing?.observed,
    input.timing?.durableRestored,
    m?.generation,
    m?.phase,
    m?.retryAttempt,
    m?.completed?.attempt,
    s?.completed,
    s?.failures,
    s?.cancelled,
    s?.interrupted,
    s?.incomplete,
  ]);
}

/** A sampled read model, never a measurement accumulator or a historical reconstruction. */
export function sampleTimingPresentation(input: TimingPresentationInput, now: number) {
  const timing = input.timing?.observed === false ? null : input.timing;
  const totals = projectSessionTiming(timing, now);
  const range = input.activityRange;
  // Older direct consumers without range provenance can compare frozen totals only.
  // An open phase cannot be compared to an unknown activity cutoff.
  const comparable = range
    ? validActivityRange(range) &&
      Boolean(
        timing &&
        Number.isFinite(now) &&
        range.endMs! <= now &&
        range.endMs! >= timing.boundaryAt &&
        input.elapsed?.ms === range.endMs! - range.startMs!,
      )
    : !timing?.phase || timing.phase === "idle";
  const comparisonTotals = comparable ? projectSessionTiming(timing, range?.endMs ?? now) : null;
  return {
    input,
    sampledAt: now,
    key: timingPresentationKey(input),
    totals,
    elapsed: input.elapsed,
    comparison: {
      available: comparable,
      mismatch: comparable ? timingBreakdown(comparisonTotals, input.elapsed?.ms).mismatch : null,
    },
  };
}
