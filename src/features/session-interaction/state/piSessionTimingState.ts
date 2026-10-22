import type { PayloadAction } from "@reduxjs/toolkit";
import {
  transitionSessionTiming,
  type PiIdleBoundary,
  type PiSessionTiming,
} from "../../../shared/piSessionTiming";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { receiveResponseMeasurement } from "./piResponseMeasurementState";

/** Receipt boundary classification only; never changes liveness or native measurements. */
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
        ? "wait"
        : session.isRunning
          ? model
          : !session.error && (session.status === "idle" || session.status === "connected")
            ? "idle"
            : null;
  const next = transitionSessionTiming(session.sessionTiming, phase, at, idleBoundary);
  if (next && (next !== session.sessionTiming || next.modelPhase !== model))
    session.sessionTiming = { ...next, modelPhase: model };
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

export function receiveTimingMeasurement(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string } & PiResponseObservation>,
) {
  const session = state.sessions[action.payload.sessionId];
  const previous = session?.responseMeasurement;
  receiveResponseMeasurement(state, action);
  if (!session || session.responseMeasurement === previous) return;
  const measurement = session.responseMeasurement?.measurement;
  // Phase accounting follows reducer application order, like stream/tool facts.
  // Buffered measurements retain an earlier receivedAt only for rate calibration;
  // replaying that receipt here falsely looks like a backwards wall clock.
  if (measurement?.phase === "streaming" && measurement.firstMs !== null)
    observeTiming(session, "stream");
  else if (
    measurement?.phase === "waiting" ||
    measurement?.phase === "retrying" ||
    measurement?.phase === "compacting"
  )
    observeTiming(session, "wait");
}
