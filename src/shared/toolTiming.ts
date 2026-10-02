/** Bounded frontend observations, never native subprocess/CPU measurements. */
export interface ToolTimingObservation {
  basis: "frontend-observed-v1";
  toolUseId: string;
  argumentStartedAt?: number;
  executionStartedAt?: number;
  resultAt?: number;
}

export const TOOL_TIMING_BASIS =
  "Preparation: first observed argument streaming to matching execution start; excludes earlier AI thinking. Execution: matching tool-use start to result arrival, frontend-observed elapsed, not CPU time. Total: Preparation + Execution, the ranking and 5s threshold basis. Unavailable: missing, historical or invalid observations; legacy durations are not reinterpreted.";

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function deriveToolTiming(
  timing: ToolTimingObservation | undefined,
  toolUseId: string,
  resultTs: number,
): { preparationMs: number | null; executionMs: number | null; totalMs: number | null } {
  const unavailable = { preparationMs: null, executionMs: null, totalMs: null };
  if (!toolUseId || timing?.basis !== "frontend-observed-v1" || timing.toolUseId !== toolUseId)
    return unavailable;
  const { argumentStartedAt: argument, executionStartedAt: execution, resultAt: result } = timing;
  const validExecutionStart =
    validTimestamp(execution) && validTimestamp(resultTs) && execution <= resultTs;
  const executionMs =
    validExecutionStart && validTimestamp(result) && result === resultTs
      ? result - execution
      : null;
  const preparationMs =
    validExecutionStart && validTimestamp(argument) && argument <= execution
      ? execution - argument
      : null;
  // Partial execution remains useful, but missing streaming never proves zero preparation.
  const totalMs =
    preparationMs !== null && executionMs !== null ? preparationMs + executionMs : null;
  return { preparationMs, executionMs, totalMs };
}
