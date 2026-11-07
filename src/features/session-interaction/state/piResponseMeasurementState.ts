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
  if (!validResponseMeasurement(measurement)) {
    if (
      Number.isSafeInteger(measurement?.sequence) &&
      session.responseMeasurement?.measurement.modelOutput
    ) {
      // A rejected newer population cannot leave an apparently complete old native pair.
      session.responseMeasurement.measurement.modelOutput.complete = false;
      session.responseMeasurement.measurement.modelOutput.decode = null;
    }
    return;
  }
  session.responseMeasurement = { measurement, receivedAt };
}

export function endResponseMeasurement(session: PiRpcSessionState): void {
  if (!session.responseMeasurement) return;
  const measurement = session.responseMeasurement.measurement;
  if (measurement.modelOutput && ["waiting", "streaming"].includes(measurement.phase)) {
    measurement.modelOutput.complete = false; // Frontend settlement alone cannot seal native tokens.
    measurement.modelOutput.decode = null;
  }
  session.responseMeasurement.measurement.phase = "idle";
  session.responseMeasurement.measurement.samples = [];
  session.responseMeasurement.measurement.outputActive = false;
  session.responseMeasurement.measurement.outputElapsedMs = 0;
  session.responseMeasurement.measurement.firstMs = null;
  session.responseMeasurement.measurement.lastMs = null;
}
