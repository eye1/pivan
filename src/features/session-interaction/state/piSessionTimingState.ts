import type { PayloadAction } from "@reduxjs/toolkit";
import {
  transitionSessionTiming,
  type PiIdleBoundary,
  type PiSessionTiming,
  type PiTimingBaseline,
  validTimingBaseline,
  validTimingTotals,
  type PiTimingTotals,
} from "../../../shared/piSessionTiming";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { receiveResponseMeasurement } from "./piResponseMeasurementState";

export const timingReducers = {
  responseMeasurementReceived: receiveTimingMeasurement,
  recoveryTimingApplied: recoverTimingBaseline,
  durableTimingReceived: receiveDurableTiming,
};

export interface PiTimingState {
  sessionTiming?: PiSessionTiming;
  timingRestoreApplied?: boolean;
}

export function observeTiming(
  session: PiRpcSessionState,
  modelPhase?: PiSessionTiming["modelPhase"],
  at = Date.now(),
  idleBoundary?: PiIdleBoundary,
) {
  if (!session.isConnected) return;
  const model = modelPhase === undefined ? (session.sessionTiming?.modelPhase ?? null) : modelPhase;
  const phase = Object.keys(session.liveResponse?.executions ?? {}).length
    ? "tool"
    : session.activeQuestion && session.isRunning
      ? "idle"
      : session.liveResponse?.compacting
        ? "model"
        : session.isRunning
          ? model
          : !session.error && (session.status === "idle" || session.status === "connected")
            ? "idle"
            : null;
  const next = transitionSessionTiming(session.sessionTiming, phase, at, idleBoundary);
  if (next && (next !== session.sessionTiming || next.modelPhase !== model))
    session.sessionTiming = { ...next, modelPhase: model };
}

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
    totals: { ...baseline.totals },
    observed: baseline.observed !== false,
    durableRestored: baseline.durableRestored,
    durableCovered: baseline.durableRestored ? { ...baseline.totals } : undefined,
    phase: current?.phase ?? null,
    boundaryAt: at,
    modelPhase: current?.modelPhase ?? null,
    pendingIdle: matchingIdle ? { ...pending } : (current?.pendingIdle ?? null),
  };
}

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
    for (const key of ["idle", "model", "tool"] as const)
      merged[key] += Math.max(0, totals[key] - (current.durableCovered?.[key] ?? 0));
    if (!validTimingTotals(merged)) return;
  }
  session.timingRestoreApplied = true;
  session.sessionTiming = {
    ...current,
    totals: merged,
    observed: totals !== null || current.observed !== false,
    durableRestored: true,
  };
}

export function freezeSessionTiming(session: PiRpcSessionState) {
  if (session.sessionTiming)
    session.sessionTiming = transitionSessionTiming(session.sessionTiming, null, Date.now(), {
      type: "discard",
    });
}

export function observeRunStart(session: PiRpcSessionState, newRun: boolean) {
  observeTiming(
    session,
    newRun ? null : undefined,
    Date.now(),
    newRun ? { type: "complete", questionId: null } : undefined,
  );
}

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
  if (matched) observeTiming(session, "model", Date.now(), { type: "complete", questionId: id });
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
  if (!session || session.responseMeasurement === previous) return;
  const phase = session.responseMeasurement?.measurement.phase;
  if (phase === "waiting" || phase === "retrying" || phase === "compacting")
    observeTiming(session, "model");
}
