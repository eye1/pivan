import type { PayloadAction } from "@reduxjs/toolkit";
import {
  normalizeSessionUsage,
  type PiSessionStatusSnapshot,
} from "../../../shared/piSessionStatus";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { applyPiRpcStatusSnapshot } from "../../../store/slices/piRpcStatusSnapshot";

export const createInitialSessionState = (sessionId: string): PiRpcSessionState => ({
  sessionId,
  isConnected: false,
  isRunning: false,
  status: "disconnected",
  currentModel: null,
  contextWindow: null,
  currentThinkingLevel: null,
  thinkingCapabilities: null,
  contextPct: 0,
  turnCount: 0,
  sessionCost: 0,
  sessionUsage: null,
  activityLog: [],
  activeQuestion: null,
  error: null,
  activeSessionPath: null,
});

/** History representation may change without changing the live RPC identity. */
export function replaceSessionPath(session: PiRpcSessionState, sessionPath: string | null) {
  if (session.activeSessionPath !== sessionPath) {
    session.contextWindow = null;
    session.sessionUsage = null;
  }
  if (session.activeSessionPath && session.activeSessionPath !== sessionPath) {
    session.liveResponse = undefined;
    session.sessionTiming = undefined;
  }
  session.activeSessionPath = sessionPath;
}

export function receiveStatusSnapshot(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string } & Partial<Omit<PiSessionStatusSnapshot, "status">>>,
) {
  const { sessionId, ...snapshot } = action.payload;
  state.sessions[sessionId] ??= createInitialSessionState(sessionId);
  applyPiRpcStatusSnapshot(state.sessions[sessionId], snapshot);
}

export function receiveSessionUsage(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    sessionUsage: PiSessionStatusSnapshot["sessionUsage"];
    sessionPath?: string | null;
  }>,
) {
  const { sessionId, sessionUsage, sessionPath } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  // Clears have no identity; non-null external usage must match the Redux path too.
  if (
    sessionUsage &&
    (!session.isConnected ||
      session.isRestoringSession ||
      sessionPath !== (session.activeSessionPath ?? null))
  )
    return;
  session.sessionUsage = normalizeSessionUsage(sessionUsage);
}

export function sessionRestorationStarted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) {
    state.sessions[action.payload].isRestoringSession = true;
    state.sessions[action.payload].contextWindow = null;
    state.sessions[action.payload].sessionUsage = null;
  }
}

export function sessionRestorationCompleted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = false;
}
