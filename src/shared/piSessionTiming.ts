/** Frontend-observed exclusive coverage; native storage holds numeric snapshots only. */
export type PiTimingPhase = "idle" | "wait" | "stream" | "tool";
export type PiStreamSubtype = "thinking" | "text" | "arguments";
export type PiTimingTotals = Record<PiTimingPhase, number> & {
  /** Disjoint supported portions of raw stream; absence means legacy coverage. */
  split?: Record<PiStreamSubtype, number>;
};
export type PiIdleBoundary =
  { type: "start" | "complete"; questionId: string | null } | { type: "discard" };
export interface PiSessionTiming {
  /** Runtime population fence, absent before first receipt; null means unmatched coverage. Never persisted. */
  outputGeneration?: number | null;
  totals: PiTimingTotals;
  streamSubtype?: PiStreamSubtype | null;
  /** False until credible work or a validated saved baseline exists. */
  observed?: boolean;
  durableRestored?: boolean;
  /** Same-native captured coverage already including the durable baseline. */
  durableCovered?: PiTimingTotals;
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
  totals: PiTimingTotals;
  pendingIdle: PiSessionTiming["pendingIdle"];
  durableRestored?: boolean;
  observed?: boolean;
}

export function validTimingTotals(totals: PiTimingTotals | null | undefined): boolean {
  if (!totals) return false;
  const values = [totals.idle, totals.wait, totals.stream, totals.tool];
  const split = totals.split;
  return (
    values.every(validMs) &&
    validMs(values.reduce((sum, value) => sum + value, 0)) &&
    (split === undefined ||
      (split !== null &&
        [split.thinking, split.text, split.arguments].every(validMs) &&
        split.thinking + split.text + split.arguments <= totals.stream))
  );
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
  subtype?: PiStreamSubtype | null,
): PiSessionTiming | undefined {
  const streamSubtype =
    phase === "stream"
      ? subtype === undefined
        ? (previous?.streamSubtype ?? null)
        : subtype
      : null;
  if (!Number.isFinite(at) || at < 0 || at > Number.MAX_SAFE_INTEGER)
    return previous && idleBoundary ? { ...previous, pendingIdle: null } : previous;
  if (!previous) {
    return {
      totals: { idle: 0, wait: 0, stream: 0, tool: 0 },
      streamSubtype,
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
    return {
      ...previous,
      outputGeneration: null,
      phase: null,
      streamSubtype: null,
      boundaryAt: at,
      pendingIdle: null,
    };
  if (
    idleBoundary?.type === "start" &&
    previous.pendingIdle?.questionId === idleBoundary.questionId
  )
    idleBoundary = undefined;
  if (
    phase === previous.phase &&
    streamSubtype === (previous.streamSubtype ?? null) &&
    !idleBoundary
  )
    return previous;
  const totals = projectSessionTiming(previous, at)!;
  let pendingIdle = previous.pendingIdle ? { ...previous.pendingIdle } : null;
  if (previous.phase === "idle") {
    if (pendingIdle) pendingIdle.ms += at - previous.boundaryAt;
  }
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
    streamSubtype,
    boundaryAt: at,
    observed:
      previous.observed !== false || (phase !== null && phase !== "idle") || totals.idle > 0,
  };
}

/** Open Idle is never projected; other known phases retain the visibility-independent delta. */
export function projectSessionTiming(timing: PiSessionTiming | null | undefined, now: number) {
  if (!timing) return null;
  const totals = {
    ...timing.totals,
    ...(timing.totals.split ? { split: { ...timing.totals.split } } : {}),
  };
  const delta = now - timing.boundaryAt;
  if (
    timing.phase &&
    timing.phase !== "idle" &&
    Number.isFinite(delta) &&
    delta >= 0 &&
    now <= Number.MAX_SAFE_INTEGER
  ) {
    totals[timing.phase] += delta;
    if (timing.phase === "stream" && timing.streamSubtype) {
      totals.split ??= { thinking: 0, text: 0, arguments: 0 };
      totals.split[timing.streamSubtype] += delta;
    }
  }
  return totals;
}
