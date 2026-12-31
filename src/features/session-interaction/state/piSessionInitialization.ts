import type { PayloadAction } from "@reduxjs/toolkit";
import {
  normalizeSessionUsage,
  normalizeSessionCompactionCount,
  normalizeSessionUserMessageCount,
  type PiSessionStatusSnapshot,
} from "../../../shared/piSessionStatus";
import type { PiSessionPathFact } from "../../../shared/piSessionIdentity";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";
import { applyPiRpcStatusSnapshot } from "./piRpcStatusSnapshot";
import { clearConnectionRecovery } from "./piSessionPresentationState";
import { freezeSessionTiming, observeTiming } from "./piSessionTimingState";
import { resetActivityIdentity } from "./piSessionActivityRangeState";
import { resetQueuedInput } from "./piOperatorInputState";

const createInitialSessionState = (sessionId: string): PiRpcSessionState => ({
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
  sessionCompactionCount: null,
  sessionUserMessageCount: null,
  activityLog: [],
  activeQuestion: null,
  error: null,
  activeSessionPath: null,
});

export function startSessionConnection(state: PiRpcState, action: PayloadAction<string>) {
  const sid = action.payload;
  state.sessions[sid] ??= createInitialSessionState(sid);
  const session = state.sessions[sid];
  state.connectionSequence = (state.connectionSequence ?? 0) + 1;
  session.connectionGeneration = state.connectionSequence;
  clearConnectionRecovery(session);
  resetActivityIdentity(session);
  session.activityRuntimeSessionId = undefined;
  session.pendingInputId = undefined;
  resetQueuedInput(session);
  session.contextGeneration = (session.contextGeneration ?? 0) + 1;
  session.contextComposition = undefined;
  session.toolBoundaryGuard = undefined;
  session.sessionTiming = undefined;
  session.timingRestoreApplied = undefined;
  session.sessionUsage = null;
  session.sessionCompactionCount = null;
  session.sessionUserMessageCount = null;
  session.status = "connecting";
  session.ended = false;
  session.contextPct = 0;
  session.contextWindow = null;
  session.turnCount = 0;
  session.liveResponse = undefined;
  session.responseMeasurement = undefined;
}

export function disconnectSession(session: PiRpcSessionState) {
  clearConnectionRecovery(session);
  session.activityHistoryRequest = undefined;
  session.pendingInputId = undefined;
  resetQueuedInput(session);
  session.contextGeneration = (session.contextGeneration ?? 0) + 1;
  session.contextComposition = undefined;
  session.liveResponse = undefined;
  session.responseMeasurement = undefined;
  freezeSessionTiming(session);
  session.isConnected = false;
  session.toolBoundaryGuard = undefined;
  session.sessionUsage = null;
  session.sessionCompactionCount = null;
  session.sessionUserMessageCount = null;
  session.contextWindow = null;
  session.contextPct = 0;
  session.turnCount = 0;
  session.status = session.error ? "error" : "disconnected";
  session.isRunning = false;
  session.thinkingCapabilities = null;
}

export function recoverLiveFacts(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    toolBoundaryGuardEnabled?: boolean | null;
    running: boolean;
    compacting: boolean;
    tools: string[];
    question: {
      id: string;
      method: string;
      title?: string;
      options?: string[];
      message?: string;
    } | null;
  }>,
) {
  const { sessionId, running, compacting, tools, question } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  session.isConnected = true;
  session.ended = false;
  if (typeof action.payload.toolBoundaryGuardEnabled === "boolean") {
    session.toolBoundaryGuard = {
      enabled: action.payload.toolBoundaryGuardEnabled,
      applying: false,
      requestId: 0,
      error: null,
    };
  }
  session.sessionCost = null;
  session.isRunning = running;
  session.pendingInputId = undefined;
  resetQueuedInput(session);
  session.status = running ? "running" : "idle";
  session.liveResponse = {
    phase: question ? "paused" : "unknown",
    compacting,
    tools: Object.fromEntries(tools.map((id) => [id, "executing" as const])),
    executions: Object.fromEntries(
      tools.map((id) => [id, { toolId: id, name: "", startedAt: Date.now() }]),
    ),
  };
  session.activeQuestion = question
    ? {
        id: question.id,
        method: question.method,
        params: { title: question.title, options: question.options, message: question.message },
      }
    : null;
  observeTiming(
    session,
    null,
    Date.now(),
    question && running ? { type: "start", questionId: question.id } : undefined,
  );
}

export function replaceSessionPath(
  session: PiRpcSessionState,
  sessionPath: string | null,
  preserveActivityRange = false,
) {
  if (session.activeSessionPath !== sessionPath) {
    session.forkedFromSessionFile = undefined;
    session.linkedBriefPath = undefined;
    session.openQuestions = undefined;
    clearConnectionRecovery(session);
    if (session.activityHistoryRequest?.sessionPath !== sessionPath)
      session.activityHistoryRequest = undefined;
    session.contextGeneration = (session.contextGeneration ?? 0) + 1;
    session.contextComposition = undefined;
    session.contextWindow = null;
    session.sessionUsage = null;
    session.sessionCompactionCount = null;
    session.sessionUserMessageCount = null;
  }
  if (session.activeSessionPath && session.activeSessionPath !== sessionPath) {
    if (!preserveActivityRange) resetActivityIdentity(session);
    session.activityRuntimeSessionId = undefined;
    session.pendingInputId = undefined;
    session.messageLikes = undefined;
    resetQueuedInput(session);
    session.contextPct = 0;
    session.liveResponse = undefined;
    session.sessionTiming = undefined;
    session.timingRestoreApplied = undefined;
  }
  session.activeSessionPath = sessionPath;
}

export function receiveSessionPath(
  state: PiRpcState,
  action: PayloadAction<PiSessionPathFact & { sessionId: string }>,
) {
  const { sessionId, sessionPath, savedSessionId, forkedFromSessionFile, linkedBriefPath } =
    action.payload;
  const { openQuestions } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  if (
    session.activeSessionPath &&
    session.activeSessionPath !== sessionPath &&
    session.responseMeasurement?.measurement.callStatistics?.sessionPath !== sessionPath
  )
    session.responseMeasurement = undefined;
  replaceSessionPath(session, sessionPath);
  if (sessionPath && forkedFromSessionFile) session.forkedFromSessionFile = forkedFromSessionFile;
  if (linkedBriefPath !== undefined) session.linkedBriefPath = linkedBriefPath ?? undefined;
  if (openQuestions !== undefined) session.openQuestions = openQuestions || undefined;
  if (savedSessionId) {
    const priorIdentity = session.activityRuntimeSessionId ?? session.activityRange?.sessionId;
    if (priorIdentity && priorIdentity !== savedSessionId) resetActivityIdentity(session);
    session.activityRuntimeSessionId = savedSessionId;
  }
}

export function receiveStatusSnapshot(
  state: PiRpcState,
  action: PayloadAction<{ sessionId: string } & Partial<Omit<PiSessionStatusSnapshot, "status">>>,
) {
  const { sessionId, ...snapshot } = action.payload;
  state.sessions[sessionId] ??= createInitialSessionState(sessionId);
  const session = state.sessions[sessionId];
  const model = session.currentModel;
  const capacity = session.contextWindow;
  applyPiRpcStatusSnapshot(session, snapshot);
  if (model !== session.currentModel || capacity !== session.contextWindow) {
    session.contextGeneration = (session.contextGeneration ?? 0) + 1;
    session.contextComposition = undefined;
  }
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
  if (
    sessionUsage &&
    (!session.isConnected ||
      session.isRestoringSession ||
      sessionPath !== (session.activeSessionPath ?? null))
  )
    return;
  session.sessionUsage = normalizeSessionUsage(sessionUsage);
}

export function receiveSessionCompactionCount(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    sessionCompactionCount: number | null;
    sessionPath?: string | null;
  }>,
) {
  const { sessionId, sessionCompactionCount, sessionPath } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  if (sessionPath !== undefined && sessionPath !== (session.activeSessionPath ?? null)) return;
  const count = normalizeSessionCompactionCount(sessionCompactionCount);
  if (
    count !== null &&
    (!session.isConnected ||
      session.isRestoringSession ||
      sessionPath !== (session.activeSessionPath ?? null))
  )
    return;
  session.sessionCompactionCount = count;
}

export function receiveSessionUserMessageCount(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    sessionUserMessageCount: number | null;
    sessionPath?: string | null;
  }>,
) {
  const { sessionId, sessionUserMessageCount, sessionPath } = action.payload;
  const session = state.sessions[sessionId];
  if (!session) return;
  if (sessionPath !== undefined && sessionPath !== (session.activeSessionPath ?? null)) return;
  const count = normalizeSessionUserMessageCount(sessionUserMessageCount);
  if (
    count !== null &&
    (!session.isConnected ||
      session.isRestoringSession ||
      sessionPath !== (session.activeSessionPath ?? null))
  )
    return;
  session.sessionUserMessageCount = count;
}

export function sessionRestorationStarted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) {
    state.sessions[action.payload].isRestoringSession = true;
    state.sessions[action.payload].contextGeneration =
      (state.sessions[action.payload].contextGeneration ?? 0) + 1;
    state.sessions[action.payload].contextComposition = undefined;
    state.sessions[action.payload].contextPct = 0;
    state.sessions[action.payload].contextWindow = null;
    state.sessions[action.payload].sessionUsage = null;
    state.sessions[action.payload].sessionCompactionCount = null;
    state.sessions[action.payload].sessionUserMessageCount = null;
  }
}

export function sessionRestorationCompleted(state: PiRpcState, action: PayloadAction<string>) {
  if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = false;
}
