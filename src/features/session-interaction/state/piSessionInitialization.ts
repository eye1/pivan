import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export const createInitialSessionState = (sessionId: string): PiRpcSessionState => ({
  sessionId,
  isConnected: false,
  isRunning: false,
  status: "disconnected",
  currentModel: null,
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

export function sessionRestorationStarted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = true;
}

export function sessionRestorationCompleted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = false;
}
