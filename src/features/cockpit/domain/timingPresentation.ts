import type { PiSessionActivityRange } from "../../../shared/piActivity";
import type { PiResponseMeasurement } from "../../../shared/piResponseMeasurement";
import { projectSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";
import {
  formatSessionElapsedMs,
  validActivityRange,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";
import { timingBreakdown, validTimingMs } from "./timingBreakdown";

export interface TimingPresentationInput {
  timing?: PiSessionTiming | null;
  elapsed?: PiSessionElapsed | null;
  activityRange?: PiSessionActivityRange | null;
  identity?: string;
  boundary?: string;
  measurement?: PiResponseMeasurement | null;
}

export function timingPresentationKey(input: TimingPresentationInput): string {
  const m = input.measurement;
  const s = m?.callStatistics?.summary;
  return JSON.stringify([
    input.identity,
    input.boundary,
    input.timing?.phase,
    input.timing?.boundaryAt,
    input.timing?.observed,
    input.timing?.durableRestored,
    m?.callStatistics?.restored,
    m?.generation,
    m?.attempt,
    m?.phase,
    m?.retryAttempt,
    s?.completed,
    s?.failures,
    s?.cancelled,
    s?.interrupted,
    s?.incomplete,
  ]);
}

export function sampleTimingPresentation(input: TimingPresentationInput, now: number) {
  const timing = input.timing?.observed === false ? null : input.timing;
  const totals = projectSessionTiming(timing, now);
  const range = input.activityRange;
  const liveMs =
    (timing?.phase === "model" || timing?.phase === "tool") &&
    validActivityRange(range) &&
    range.stopMessageId === null &&
    validTimingMs(now) &&
    validTimingMs(timing.boundaryAt) &&
    now >= range.endMs! &&
    now >= timing.boundaryAt
      ? now - range.startMs!
      : null;
  const elapsed =
    liveMs === null ? input.elapsed : { ms: liveMs, label: formatSessionElapsedMs(liveMs) };
  const comparableAtActivityEnd = range
    ? validActivityRange(range) &&
      Boolean(
        timing &&
        Number.isFinite(now) &&
        range.endMs! <= now &&
        range.endMs! >= timing.boundaryAt &&
        input.elapsed?.ms === range.endMs! - range.startMs!,
      )
    : !timing?.phase || timing.phase === "idle";
  const comparable = liveMs !== null || comparableAtActivityEnd;
  const comparisonTotals =
    liveMs !== null
      ? totals
      : comparable
        ? projectSessionTiming(timing, range?.endMs ?? now)
        : null;
  return {
    input,
    sampledAt: now,
    key: timingPresentationKey(input),
    totals,
    elapsed,
    comparison: {
      available: comparable,
      mismatch: comparable ? timingBreakdown(comparisonTotals, elapsed?.ms).mismatch : null,
    },
  };
}
