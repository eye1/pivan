import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcState } from "./piRpcSlice";

export interface PiThinkingCapabilitiesState {
  requestId?: number;
  model: string | null;
  levels: string[];
  status: "loading" | "ready" | "unavailable";
  warning: string | null;
  fetchedAt: number | null;
}

type Request = { sessionId: string; model: string | null; requestId?: number };
export function requestThinkingCapabilities(state: PiRpcState, action: PayloadAction<Request>) {
  const { sessionId, model, requestId } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  session.thinkingCapabilities = {
    requestId,
    model,
    levels: [],
    status: "loading",
    warning: null,
    fetchedAt: null,
  };
}
function acceptsReply(state: PiRpcState, { sessionId, model, requestId }: Request) {
  const session = state.sessions[sessionId];
  if (!session) return false;
  if (
    requestId !== undefined &&
    (!session.isConnected || session.thinkingCapabilities?.requestId !== requestId)
  )
    return false;
  return model === null || (session.currentModel ?? null) === model;
}
export function receiveThinkingCapabilities(
  state: PiRpcState,
  action: PayloadAction<Request & { levels: string[] }>,
) {
  if (!acceptsReply(state, action.payload)) return;
  const { sessionId, model, levels } = action.payload;
  const session = state.sessions[sessionId];
  session.thinkingCapabilities = {
    model: model ?? session.currentModel ?? null,
    levels,
    status: "ready",
    warning: null,
    fetchedAt: Date.now(),
  };
}
export function thinkingCapabilitiesFailed(
  state: PiRpcState,
  action: PayloadAction<Request & { warning: string }>,
) {
  if (!acceptsReply(state, action.payload)) return;
  const { sessionId, model, warning } = action.payload;
  const session = state.sessions[sessionId];
  session.thinkingCapabilities = {
    model: model ?? session.currentModel ?? null,
    levels: [],
    status: "unavailable",
    warning,
    fetchedAt: Date.now(),
  };
}
