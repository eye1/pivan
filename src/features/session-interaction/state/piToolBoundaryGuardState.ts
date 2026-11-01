import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcState } from "./piRpcSlice";

export interface PiToolBoundaryGuardState {
  enabled: boolean | null;
  applying: boolean;
  desired?: boolean;
  requestId: number;
  error: string | null;
}
interface RequestIdentity {
  sessionId: string;
  generation: number;
  requestId: number;
}

export function requestToolBoundaryGuard(
  state: PiRpcState,
  action: PayloadAction<RequestIdentity & { desired?: boolean }>,
) {
  const session = state.sessions[action.payload.sessionId];
  if (!session?.isConnected || session.connectionGeneration !== action.payload.generation) return;
  session.toolBoundaryGuard = {
    enabled: session.toolBoundaryGuard?.enabled ?? null,
    applying: true,
    desired: action.payload.desired,
    requestId: action.payload.requestId,
    error: null,
  };
}

export function settleToolBoundaryGuard(
  state: PiRpcState,
  action: PayloadAction<RequestIdentity & { enabled?: boolean; error?: string }>,
) {
  const session = state.sessions[action.payload.sessionId];
  const guard = session?.toolBoundaryGuard;
  if (
    !session?.isConnected ||
    session.connectionGeneration !== action.payload.generation ||
    guard?.requestId !== action.payload.requestId
  )
    return;
  guard.applying = false;
  guard.error = action.payload.error ?? null;
  if (typeof action.payload.enabled === "boolean") {
    guard.enabled = action.payload.enabled;
    guard.desired = undefined;
  }
}
