/** Frontend-observed exclusive coverage; native storage holds numeric snapshots only. */
export type PiTimingPhase = "idle" | "wait" | "stream" | "tool";
export type PiIdleBoundary =
  { type: "start" | "complete"; questionId: string | null } | { type: "discard" };
export interface PiSessionTiming {
  totals: Record<PiTimingPhase, number>;
  /** False until credible work or a validated saved baseline exists. */
  observed?: boolean;
  durableRestored?: boolean;
  /** Same-native captured coverage already including the durable baseline. */
  durableCovered?: Record<PiTimingPhase, number>;
  phase: PiTimingPhase | null;
  boundaryAt: number;
  modelPhase: "wait" | "stream" | null;
  /** null questionId is a between-run wait; only exclusive observed portions accumulate. */
  pendingIdle: { questionId: string | null; ms: number } | null;
}

export interface PiTimingBaseline {
  sessionId: string;
  sessionPath: string;
  generation: number;
  totals: Record<PiTimingPhase, number>;
  pendingIdle: PiSessionTiming["pendingIdle"];
  durableRestored?: boolean;
  observed?: boolean;
}

export function validTimingTotals(
  totals: Record<PiTimingPhase, number> | null | undefined,
): boolean {
  if (!totals) return false;
  const values = [totals.idle, totals.wait, totals.stream, totals.tool];
  return values.every(validMs) && validMs(values.reduce((sum, value) => sum + value, 0));
}

const validMs = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
export function validTimingBaseline(value: PiTimingBaseline): boolean {
  return Boolean(
    value &&
    Number.isSafeInteger(value.generation) &&
    value.generation > 0 &&
    typeof value.sessionId === "string" &&
    value.sessionId.length > 0 &&
    value.sessionId.length <= 4096 &&
    typeof value.sessionPath === "string" &&
    value.sessionPath.startsWith("/") &&
    value.sessionPath.length <= 4096 &&
    value.totals &&
    validTimingTotals(value.totals) &&
    (value.durableRestored === undefined || typeof value.durableRestored === "boolean") &&
    (value.observed === undefined || typeof value.observed === "boolean") &&
    (value.pendingIdle === null ||
      (value.pendingIdle &&
        validMs(value.pendingIdle.ms) &&
        (value.pendingIdle.questionId === null ||
          (typeof value.pendingIdle.questionId === "string" &&
            value.pendingIdle.questionId.length > 0 &&
            value.pendingIdle.questionId.length <= 4096)))),
  );
}

/** Freeze only observed coverage. Never carry an open wall-clock boundary over a reset. */
export function captureSessionTiming(
  timing: PiSessionTiming,
  sessionId: string,
  sessionPath: string,
  at: number,
  generation: number,
): PiTimingBaseline | null {
  if (timing.observed === false && !timing.pendingIdle) return null;
  const totals = projectSessionTiming(timing, at);
  if (!totals || !validMs(at) || at < timing.boundaryAt) return null;
  const pendingIdle = timing.pendingIdle
    ? {
        ...timing.pendingIdle,
        ms: timing.pendingIdle.ms + (timing.phase === "idle" ? at - timing.boundaryAt : 0),
      }
    : null;
  const baseline = {
    sessionId,
    sessionPath,
    generation,
    totals,
    pendingIdle,
    ...(timing.observed === false ? { observed: false } : {}),
    ...(timing.durableRestored ? { durableRestored: true } : {}),
  };
  return validTimingBaseline(baseline) ? baseline : null;
}

export function transitionSessionTiming(
  previous: PiSessionTiming | undefined,
  phase: PiTimingPhase | null,
  at: number,
  idleBoundary?: PiIdleBoundary,
): PiSessionTiming | undefined {
  if (!Number.isFinite(at) || at < 0 || at > Number.MAX_SAFE_INTEGER)
    return previous && idleBoundary ? { ...previous, pendingIdle: null } : previous;
  if (!previous) {
    return {
      totals: { idle: 0, wait: 0, stream: 0, tool: 0 },
      observed: phase !== null && phase !== "idle",
      phase,
      boundaryAt: at,
      modelPhase: null,
      pendingIdle:
        idleBoundary?.type === "start" ? { questionId: idleBoundary.questionId, ms: 0 } : null,
    };
  }
  // A backwards wall clock discards uncertain coverage, including a pending operator wait.
  if (at < previous.boundaryAt)
    return { ...previous, phase: null, boundaryAt: at, pendingIdle: null };
  if (
    idleBoundary?.type === "start" &&
    previous.pendingIdle?.questionId === idleBoundary.questionId
  )
    idleBoundary = undefined;
  if (phase === previous.phase && !idleBoundary) return previous;
  const totals = { ...previous.totals };
  let pendingIdle = previous.pendingIdle ? { ...previous.pendingIdle } : null;
  if (previous.phase === "idle") {
    if (pendingIdle) pendingIdle.ms += at - previous.boundaryAt;
  } else if (previous.phase) totals[previous.phase] += at - previous.boundaryAt;
  if (idleBoundary?.type === "complete") {
    if (pendingIdle?.questionId === idleBoundary.questionId) totals.idle += pendingIdle.ms;
    pendingIdle = null;
  } else if (idleBoundary?.type === "start") {
    pendingIdle = { questionId: idleBoundary.questionId, ms: 0 };
  } else if (idleBoundary?.type === "discard") {
    pendingIdle = null;
  }
  return {
    ...previous,
    totals,
    pendingIdle,
    phase,
    boundaryAt: at,
    observed:
      previous.observed !== false || (phase !== null && phase !== "idle") || totals.idle > 0,
  };
}

/** Open Idle is never projected; other known phases retain the visibility-independent delta. */
export function projectSessionTiming(timing: PiSessionTiming | null | undefined, now: number) {
  if (!timing) return null;
  const totals = { ...timing.totals };
  const delta = now - timing.boundaryAt;
  if (
    timing.phase &&
    timing.phase !== "idle" &&
    Number.isFinite(delta) &&
    delta >= 0 &&
    now <= Number.MAX_SAFE_INTEGER
  ) {
    totals[timing.phase] += delta;
  }
  return totals;
}
