import type { PayloadAction } from "@reduxjs/toolkit";
import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiSessionDelivery } from "../../../shared/piSessionDelivery";
import type { PiConnectionRecoveryPhase } from "../../../shared/piSessionStatus";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

type AddActivity = (session: PiRpcSessionState, entry: PiRpcActivityEntry) => void;
type SessionAction<T> = PayloadAction<{ sessionId: string } & T>;

export function clearConnectionRecovery(session: PiRpcSessionState): void {
  session.connectionRecovery = undefined;
  session.connectionErrorSeen = undefined;
}

export function createSessionPresentationReducers(addActivity: AddActivity) {
  return {
    sessionDiagnostic(
      state: PiRpcState,
      action: SessionAction<{ message: string; affectsOutcome?: boolean; debugOnly?: boolean }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (!session) return;
      const { affectsOutcome, debugOnly } = action.payload;
      const message = sanitizePiDiagnostic(action.payload.message);
      if (debugOnly) {
        addActivity(session, { type: "status", status: message, debugOnly: true, ts: Date.now() });
        return;
      }
      const duplicate =
        affectsOutcome &&
        session.error?.replace(/^Error:\s*/i, "") === message.replace(/^Error:\s*/i, "");
      if (affectsOutcome) {
        session.connectionErrorSeen = undefined;
        session.error = message;
      }
      if (!duplicate)
        addActivity(session, { type: "status", status: `error: ${message}`, ts: Date.now() });
    },

    statusReceived(
      state: PiRpcState,
      action: SessionAction<{
        status: string;
        delivery?: PiSessionDelivery;
        running?: boolean;
        debugOnly?: boolean;
        connectionRecovery?: PiConnectionRecoveryPhase | "cleared" | "fallback";
      }>,
    ) {
      const { sessionId, status, delivery, running, debugOnly, connectionRecovery } =
        action.payload;
      const session = state.sessions[sessionId];
      if (!session) return;
      if (connectionRecovery === "waiting" || connectionRecovery === "resuming") {
        if (session.isConnected) session.connectionRecovery = connectionRecovery;
        return;
      }
      if (connectionRecovery) clearConnectionRecovery(session);
      if (connectionRecovery === "cleared") return;
      if (running !== undefined) {
        session.pendingInputId = undefined;
        session.isRunning = running;
        session.status = running ? "running" : session.status;
      }
      addActivity(session, {
        type: "status",
        status,
        ...(delivery ? { delivery } : {}),
        ...(debugOnly ? { debugOnly } : {}),
        ts: Date.now(),
      });
    },
  };
}
