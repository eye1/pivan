import type { PayloadAction } from "@reduxjs/toolkit";
import {
  validResponseMeasurement,
  type PiResponseObservation,
} from "../../../shared/piResponseMeasurement";
import type { PiRpcState, PiRpcSessionState } from "./piRpcSlice";

export function receiveResponseMeasurement(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string } & PiResponseObservation>,
) {
  const { sessionId, measurement, receivedAt } = action.payload;
  const session = state.sessions[sessionId];
  if (!session?.isConnected || !Number.isFinite(receivedAt)) return;
  if (
    session.responseMeasurement &&
    measurement?.sequence <= session.responseMeasurement.measurement.sequence
  )
    return;
  if (!validResponseMeasurement(measurement)) return;
  session.responseMeasurement = { measurement, receivedAt };
}

export function endResponseMeasurement(session: PiRpcSessionState): void {
  if (!session.responseMeasurement) return;
  const measurement = session.responseMeasurement.measurement;
  measurement.phase = "idle";
  if (measurement.modelOutput) measurement.modelOutput.subtype = null;
  if (measurement.outputActive !== undefined) measurement.outputActive = false;
  if (measurement.outputElapsedMs !== undefined) measurement.outputElapsedMs = 0;
  measurement.firstMs = null;
}
