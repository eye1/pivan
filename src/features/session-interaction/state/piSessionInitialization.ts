import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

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
  activityLog: [],
  activeQuestion: null,
  error: null,
  activeSessionPath: null,
});

/** History representation may change without changing the live RPC identity. */
export function replaceSessionPath(session: PiRpcSessionState, sessionPath: string | null) {
  if (session.activeSessionPath !== sessionPath) session.contextWindow = null;
  if (session.activeSessionPath && session.activeSessionPath !== sessionPath) {
    session.liveResponse = undefined;
    session.sessionTiming = undefined;
  }
  session.activeSessionPath = sessionPath;
}

export function sessionRestorationStarted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) {
    state.sessions[action.payload].isRestoringSession = true;
    state.sessions[action.payload].contextWindow = null;
  }
}

export function sessionRestorationCompleted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = false;
}
