import type { PayloadAction } from "@reduxjs/toolkit";
import {
  transitionSessionTiming,
  type PiIdleBoundary,
  type PiSessionTiming,
  type PiTimingBaseline,
  validTimingBaseline,
  validTimingTotals,
  type PiTimingTotals,
  type PiStreamSubtype,
} from "../../../shared/piSessionTiming";
import {
  validResponseMeasurement,
  type PiResponseObservation,
} from "../../../shared/piResponseMeasurement";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { receiveResponseMeasurement } from "./piResponseMeasurementState";

export const timingReducers = {
  responseMeasurementReceived: receiveTimingMeasurement,
  recoveryTimingApplied: recoverTimingBaseline,
  durableTimingReceived: receiveDurableTiming,
};

export interface PiTimingState {
  /** Canonical observed phase totals; independent of activity retention/call statistics. */
  sessionTiming?: PiSessionTiming;
  /** Per-connection/path restore fence, consumed by the timing persistence adapter. */
  timingRestoreApplied?: boolean;
}

/** Receipt boundary classification only; never changes liveness or native measurements. */
export function observeTiming(
  session: PiRpcSessionState,
  modelPhase?: PiSessionTiming["modelPhase"],
  at = Date.now(),
  idleBoundary?: PiIdleBoundary,
  subtype?: PiStreamSubtype | null,
) {
  if (!session.isConnected) return;
  const model = modelPhase === undefined ? (session.sessionTiming?.modelPhase ?? null) : modelPhase;
  const phase = Object.keys(session.liveResponse?.executions ?? {}).length
    ? "tool"
    : session.activeQuestion && session.isRunning
      ? "idle"
      : session.liveResponse?.compacting
        ? "wait"
        : session.isRunning
          ? model
          : !session.error && (session.status === "idle" || session.status === "connected")
            ? "idle"
            : null;
  const next = transitionSessionTiming(session.sessionTiming, phase, at, idleBoundary, subtype);
  if (next && (next !== session.sessionTiming || next.modelPhase !== model))
    session.sessionTiming = { ...next, modelPhase: model };
}

/** Matching same-native observations only; the old open clock is never restored. */
function recoverTimingBaseline(state: PiRpcState, action: PayloadAction<PiTimingBaseline>) {
  const baseline = action.payload;
  const session = state.sessions[baseline.sessionId];
  const at = Date.now();
  if (
    !Number.isFinite(at) ||
    at < 0 ||
    at > Number.MAX_SAFE_INTEGER ||
    !validTimingBaseline(baseline) ||
    !session?.isConnected ||
    session.activeSessionPath !== baseline.sessionPath ||
    session.responseMeasurement?.measurement.generation !== baseline.generation
  )
    return;
  const current = session.sessionTiming;
  const pending = baseline.pendingIdle;
  const matchingIdle =
    pending &&
    (pending.questionId === null
      ? !session.isRunning && !session.error
      : session.isRunning && session.activeQuestion?.id === pending.questionId);
  session.sessionTiming = {
    // The token cut during the uncaptured reset gap cannot be matched to this checkpoint.
    outputGeneration: null,
    totals: { ...baseline.totals },
    observed: baseline.observed !== false,
    durableRestored: baseline.durableRestored,
    durableCovered: baseline.durableRestored ? { ...baseline.totals } : undefined,
    phase: current?.phase ?? null,
    streamSubtype: current?.streamSubtype ?? null,
    boundaryAt: at,
    modelPhase: current?.modelPhase ?? null,
    pendingIdle: matchingIdle ? { ...pending } : (current?.pendingIdle ?? null),
  };
}

/** Once-only durable baseline plus fresh local contributions; never an offline clock. */
function receiveDurableTiming(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    sessionPath: string;
    connectionGeneration: number;
    totals: PiTimingTotals | null;
  }>,
) {
  const { sessionId, sessionPath, connectionGeneration, totals } = action.payload;
  const session = state.sessions[sessionId];
  if (
    !session?.isConnected ||
    session.activeSessionPath !== sessionPath ||
    session.connectionGeneration !== connectionGeneration ||
    session.timingRestoreApplied ||
    (totals !== null && !validTimingTotals(totals))
  )
    return;
  if (!session.sessionTiming) observeTiming(session);
  const current = session.sessionTiming;
  if (!current) return;
  const merged = { ...current.totals };
  if (totals) {
    for (const key of ["idle", "wait", "stream", "tool"] as const)
      merged[key] += Math.max(0, totals[key] - (current.durableCovered?.[key] ?? 0));
    if (totals.split) {
      merged.split = { ...(current.totals.split ?? { thinking: 0, text: 0, arguments: 0 }) };
      for (const key of ["thinking", "text", "arguments"] as const)
        merged.split[key] += Math.max(
          0,
          totals.split[key] - (current.durableCovered?.split?.[key] ?? 0),
        );
    }
    if (!validTimingTotals(merged)) return;
  }
  session.timingRestoreApplied = true;
  session.sessionTiming = {
    ...current,
    totals: merged,
    ...(totals && totals.stream > 0 ? { outputGeneration: null } : {}),
    observed: totals !== null || current.observed !== false,
    durableRestored: true,
  };
}

/** Disconnect freezes known non-idle coverage and discards unfinished Idle. */
export function freezeSessionTiming(session: PiRpcSessionState) {
  if (session.sessionTiming)
    session.sessionTiming = transitionSessionTiming(session.sessionTiming, null, Date.now(), {
      type: "discard",
    });
}

/** Only a new canonical run completes a between-run candidate. */
export function observeRunStart(session: PiRpcSessionState, newRun: boolean) {
  observeTiming(
    session,
    newRun ? null : undefined,
    Date.now(),
    newRun ? { type: "complete", questionId: null } : undefined,
  );
}

/** Settlement discards unanswered questions and may begin a fresh between-run wait. */
export function observeRunSettlement(session: PiRpcSessionState, wasRunning: boolean) {
  observeTiming(
    session,
    null,
    Date.now(),
    session.error
      ? { type: "discard" }
      : wasRunning
        ? { type: "start", questionId: null }
        : undefined,
  );
}

export function observeQuestionStart(session: PiRpcSessionState, id: string) {
  observeTiming(
    session,
    undefined,
    Date.now(),
    session.isRunning ? { type: "start", questionId: id } : undefined,
  );
}

export function observeQuestionAnswer(session: PiRpcSessionState, id: string, matched: boolean) {
  if (matched) observeTiming(session, "wait", Date.now(), { type: "complete", questionId: id });
  else if (session.sessionTiming)
    session.sessionTiming = transitionSessionTiming(
      session.sessionTiming,
      session.sessionTiming.phase,
      Date.now(),
      { type: "discard" },
    );
}

function receiveTimingMeasurement(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string } & PiResponseObservation>,
) {
  const session = state.sessions[action.payload.sessionId];
  const previous = session?.responseMeasurement;
  receiveResponseMeasurement(state, action);
  if (!session) return;
  if (session.responseMeasurement === previous) {
    const incoming = action.payload.measurement;
    if (
      session.isConnected &&
      session.sessionTiming &&
      Number.isSafeInteger(incoming?.sequence) &&
      incoming.sequence > (previous?.measurement.sequence ?? 0) &&
      !validResponseMeasurement(incoming)
    )
      session.sessionTiming.outputGeneration = null; // A malformed newer cut cannot retain an unrelated numeric rate.
    return;
  }
  const measurement = session.responseMeasurement?.measurement;
  // Phase accounting follows reducer application order, like stream/tool facts.
  // Buffered measurements retain an earlier receivedAt only for rate calibration;
  // replaying that receipt here falsely looks like a backwards wall clock.
  if (measurement?.modelOutput) {
    if (!session.sessionTiming) observeTiming(session);
    const timing = session.sessionTiming;
    if (!timing) return;
    if (timing.outputGeneration === undefined) {
      const output = measurement.modelOutput;
      timing.outputGeneration =
        output.complete &&
        output.finalizedAttempts === 0 &&
        output.finalizedTokens === 0 &&
        output.activeTokens === 0 &&
        measurement.attempt <= 1 &&
        timing.totals.stream === 0 &&
        timing.phase !== "stream" &&
        !measurement.callStatistics?.restored
          ? measurement.generation
          : null;
    } else if (timing.outputGeneration !== measurement.generation) timing.outputGeneration = null;
    const subtype = measurement.modelOutput.subtype;
    if (measurement.phase === "streaming" && subtype)
      observeTiming(session, "stream", Date.now(), undefined, subtype);
    else if (["waiting", "retrying", "compacting"].includes(measurement.phase))
      observeTiming(session, "wait");
    return;
  }
  if (session.sessionTiming) session.sessionTiming.outputGeneration = null;
  if (
    measurement?.phase === "streaming" &&
    measurement.firstMs !== null &&
    measurement.outputActive !== false
  )
    observeTiming(session, "stream");
  else if (
    measurement?.phase === "waiting" ||
    measurement?.phase === "retrying" ||
    measurement?.phase === "compacting"
  )
    observeTiming(session, "wait");
}
