import type { PiSessionActivityRange } from "../../../shared/piActivity";
import {
  validResponseMeasurement,
  type PiResponseMeasurement,
} from "../../../shared/piResponseMeasurement";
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
    input.timing?.outputGeneration,
    m?.modelOutput?.complete,
    m?.modelOutput?.rateBasis,
    m?.modelOutput?.decode?.coverage,
    m?.modelOutput?.finalizedAttempts,
    m?.callStatistics?.restored,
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
  const output = input.measurement?.modelOutput;
  const decode = output?.decode;
  const valid = Boolean(input.measurement && validResponseMeasurement(input.measurement));
  // Both scalars share a validated source basis, independent of donut/history clocks.
  const outputRate =
    valid &&
    (output?.rateBasis === "nativeDelivery" || output?.rateBasis === "upstreamStream") &&
    decode
      ? decode.tokens / (decode.elapsedMs / 1000)
      : null;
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
    outputRate: outputRate !== null && Number.isFinite(outputRate) ? outputRate : null,
    generationUnavailable: valid && output?.rateBasis === "generationUnavailable",
    upstreamStream: valid && output?.rateBasis === "upstreamStream",
    elapsed: input.elapsed,
    comparison: {
      available: comparable,
      mismatch: comparable ? timingBreakdown(comparisonTotals, input.elapsed?.ms).mismatch : null,
    },
  };
}
