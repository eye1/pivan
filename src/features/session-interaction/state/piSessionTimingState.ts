import type { PayloadAction } from "@reduxjs/toolkit";
import { transitionSessionTiming, type PiSessionTiming } from "../../../shared/piSessionTiming";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { receiveResponseMeasurement } from "./piResponseMeasurementState";

/** Receipt boundary classification only; never changes liveness or native measurements. */
export function observeTiming(
  session: PiRpcSessionState,
  modelPhase?: PiSessionTiming["modelPhase"],
  at = Date.now(),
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
  const next = transitionSessionTiming(session.sessionTiming, phase, at);
  if (next && (next !== session.sessionTiming || next.modelPhase !== model))
    session.sessionTiming = { ...next, modelPhase: model };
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
  if (measurement?.phase === "streaming" && measurement.firstMs !== null)
    observeTiming(session, "stream", action.payload.receivedAt);
  else if (
    measurement?.phase === "waiting" ||
    measurement?.phase === "retrying" ||
    measurement?.phase === "compacting"
  )
    observeTiming(session, "wait", action.payload.receivedAt);
}
