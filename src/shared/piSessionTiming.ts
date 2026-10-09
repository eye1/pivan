/** Current-connection observations, not persisted/native call statistics. */
export type PiTimingPhase = "idle" | "wait" | "stream" | "tool";
export interface PiSessionTiming {
  totals: Record<PiTimingPhase, number>;
  phase: PiTimingPhase | null;
  boundaryAt: number;
  modelPhase: "wait" | "stream" | null;
}

export function transitionSessionTiming(
  previous: PiSessionTiming | undefined,
  phase: PiTimingPhase | null,
  at: number,
): PiSessionTiming | undefined {
  if (!Number.isFinite(at) || at < 0 || at > Number.MAX_SAFE_INTEGER) return previous;
  if (!previous) {
    return {
      totals: { idle: 0, wait: 0, stream: 0, tool: 0 },
      phase,
      boundaryAt: at,
      modelPhase: null,
    };
  }
  // A backwards wall clock cannot charge a new interval or extrapolate the old one.
  if (at < previous.boundaryAt) return { ...previous, phase: null, boundaryAt: at };
  if (phase === previous.phase) return previous;
  const totals = { ...previous.totals };
  if (previous.phase) totals[previous.phase] += at - previous.boundaryAt;
  return { ...previous, totals, phase, boundaryAt: at };
}

/** Presentation delta only. Hidden views retain known wall time; backwards clocks do not extrapolate. */
export function projectSessionTiming(timing: PiSessionTiming | null | undefined, now: number) {
  if (!timing) return null;
  const totals = { ...timing.totals };
  const delta = now - timing.boundaryAt;
  if (timing.phase && Number.isFinite(delta) && delta >= 0 && now <= Number.MAX_SAFE_INTEGER) {
    totals[timing.phase] += delta;
  }
  return totals;
}
