import type { PiSessionActivityRange } from "../../../shared/piActivity";
import type { PiResponseMeasurement } from "../../../shared/piResponseMeasurement";
import { projectSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";
import {
  deriveSessionRangeElapsed,
  formatSessionElapsedMs,
  validActivityRange,
} from "../../../shared/piSessionStatus";
import { timingBreakdown, validTimingMs } from "../../../shared/piTimingBreakdown";

export interface TimingPresentationInput {
  timing?: PiSessionTiming | null;
  activityRange?: PiSessionActivityRange | null;
  identity?: string;
  boundary?: string;
  measurement?: PiResponseMeasurement | null;
}

export function timingPresentationKey(input: TimingPresentationInput): string {
  const m = input.measurement;
  const s = m?.callStatistics?.summary;
  const range = input.activityRange;
  const live = liveElapsedRange(input);
  return JSON.stringify([
    range?.startMs,
    range?.complete,
    range?.stopMessageId,
    live ? null : range?.endMs,
    live ? null : (range?.activityCount ?? 0) >= 2,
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

function liveElapsedRange(input: TimingPresentationInput) {
  const { timing, activityRange } = input;
  return timing?.observed !== false &&
    (timing?.phase === "model" || timing?.phase === "tool") &&
    validTimingMs(timing.boundaryAt) &&
    validActivityRange(activityRange) &&
    activityRange.stopMessageId === null
    ? { start: activityRange.startMs!, end: activityRange.endMs!, boundary: timing.boundaryAt }
    : null;
}

export function sampleTimingPresentation(input: TimingPresentationInput, now: number) {
  const timing = input.timing?.observed === false ? null : input.timing;
  const totals = projectSessionTiming(timing, now);
  const range = input.activityRange;
  const live = liveElapsedRange(input);
  const liveMs =
    live && validTimingMs(now) && now >= live.end && now >= live.boundary ? now - live.start : null;
  const recorded = deriveSessionRangeElapsed(range);
  const elapsed =
    liveMs === null ? recorded : { ms: liveMs, label: formatSessionElapsedMs(liveMs) };
  const comparableAtActivityEnd = range
    ? validActivityRange(range) &&
      Boolean(
        timing &&
        Number.isFinite(now) &&
        range.endMs! <= now &&
        range.endMs! >= timing.boundaryAt &&
        recorded !== null,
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
    totals,
    elapsed,
    comparison: {
      available: comparable,
      mismatch: comparable ? timingBreakdown(comparisonTotals, elapsed?.ms).mismatch : null,
    },
  };
}
