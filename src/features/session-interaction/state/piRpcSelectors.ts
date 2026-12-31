import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import {
  EMPTY_PI_SESSION_STATUS_SNAPSHOT,
  normalizeContextWindow,
  normalizeSessionUsage,
  normalizeSessionCompactionCount,
  normalizeSessionUserMessageCount,
  type PiSessionStatusSnapshot,
} from "../../../shared/piSessionStatus";
import type { PiRpcActivityEntry } from "./piRpcSlice";
import type { TimingPresentationInput } from "../domain/timingPresentation";
import { isActivityHistoryCurrent } from "./piSessionActivityRangeState";

export function selectSessionActivityHistoryRequestIsCurrent(
  state: RootState,
  sessionId: string,
  requestId: string,
): boolean {
  return isActivityHistoryCurrent(state.piRpc.sessions[sessionId], requestId);
}

export function selectPiResponseMeasurementForSession(state: RootState, sessionId: string | null) {
  return sessionId ? (state.piRpc.sessions[sessionId]?.responseMeasurement ?? null) : null;
}

export function selectPiSessionTimingForSession(state: RootState, sessionId: string | null) {
  return sessionId ? (state.piRpc.sessions[sessionId]?.sessionTiming ?? null) : null;
}

export function selectTimingPresentationInput(
  state: RootState,
  id: string,
): TimingPresentationInput {
  const session = state.piRpc.sessions[id];
  return {
    activityRange: session?.activityRange,
    timing: selectPiSessionTimingForSession(state, id),
    measurement: session?.responseMeasurement?.measurement,
    identity: JSON.stringify([
      id,
      session?.activeSessionPath,
      session?.connectionGeneration,
      session?.activityIdentityGeneration,
    ]),
    boundary: JSON.stringify([
      session?.isConnected,
      session?.isRunning,
      session?.error,
      Object.entries(session?.liveResponse?.tools ?? {})
        .filter(([, status]) => status === "completed")
        .map(([id]) => id)
        .sort(),
    ]),
  };
}

export const selectPiToolExecutionForSession = createSelector(
  [
    (state: RootState, sessionId: string | null) =>
      sessionId ? state.piRpc.sessions[sessionId] : undefined,
  ],
  (session) => {
    if (!session?.isConnected || !session.isRunning || session.status !== "running") return null;
    const live = session.liveResponse;
    return (
      Object.values(live?.executions ?? {})
        .filter(
          (execution) =>
            live?.tools[execution.toolId] === "executing" && Number.isFinite(execution.startedAt),
        )
        .sort(
          (a, b) =>
            a.startedAt - b.startedAt || (a.toolId < b.toolId ? -1 : a.toolId > b.toolId ? 1 : 0),
        )[0] ?? null
    );
  },
);

const selectPiRpcSessions = (s: RootState) => s.piRpc.sessions;
const EMPTY_ACTIVITY_LOG: PiRpcActivityEntry[] = [];

type PiStatusMap = Record<string, string>;

const lastPiSessionStatusSnapshotsBySessionId = new Map<string, PiSessionStatusSnapshot>();

function samePiStatusMap(a: PiStatusMap, b: PiStatusMap): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

function normalizedNumber(value: number | undefined, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function samePiSessionStatusSnapshot(
  a: PiSessionStatusSnapshot,
  b: PiSessionStatusSnapshot,
): boolean {
  return (
    a.status === b.status &&
    a.waitingForModel === b.waitingForModel &&
    a.connectionRecovery === b.connectionRecovery &&
    a.currentModel === b.currentModel &&
    a.contextWindow === b.contextWindow &&
    a.currentThinkingLevel === b.currentThinkingLevel &&
    a.contextPct === b.contextPct &&
    a.turnCount === b.turnCount &&
    a.sessionCost === b.sessionCost &&
    a.sessionUsage?.input === b.sessionUsage?.input &&
    a.sessionUsage?.cacheRead === b.sessionUsage?.cacheRead &&
    a.sessionUsage?.cacheWrite === b.sessionUsage?.cacheWrite &&
    a.sessionCompactionCount === b.sessionCompactionCount &&
    a.sessionUserMessageCount === b.sessionUserMessageCount
  );
}

export function piSessionStatusWord(
  session: { ended?: boolean; status?: string } | null | undefined,
) {
  return session?.ended ? "ended" : (session?.status ?? "disconnected");
}

function createPiStatusSelector(display = false) {
  return createSelector(
    [selectPiRpcSessions],
    (sessions): PiStatusMap => {
      const map: PiStatusMap = {};
      for (const [sid, session] of Object.entries(sessions)) {
        const recovery = display ? session.connectionRecovery : undefined;
        const word = display ? piSessionStatusWord(session) : session.status;
        map[sid] = recovery === "waiting" ? "waiting for network" : (recovery ?? word);
      }
      return map;
    },
    { memoizeOptions: { resultEqualityCheck: samePiStatusMap } },
  );
}

export const selectPiStatuses = createPiStatusSelector();
export const selectPiDisplayStatuses = createPiStatusSelector(true);

function activityLogForSession(state: RootState, sessionId: string | null): PiRpcActivityEntry[] {
  if (!sessionId) return EMPTY_ACTIVITY_LOG;
  return state.piRpc.sessions[sessionId]?.activityLog ?? EMPTY_ACTIVITY_LOG;
}

export function selectPiRpcActivityLogForSession(
  state: RootState,
  sessionId: string | null,
): PiRpcActivityEntry[] {
  return activityLogForSession(state, sessionId);
}

export function selectPiThinkingCapabilitiesForSession(state: RootState, sessionId: string | null) {
  if (!sessionId) return null;
  return state.piRpc.sessions[sessionId]?.thinkingCapabilities ?? null;
}

export function selectPiSessionStatusSnapshotForSession(
  state: RootState,
  sessionId: string | null,
): PiSessionStatusSnapshot {
  if (!sessionId) return EMPTY_PI_SESSION_STATUS_SNAPSHOT;
  const session = state.piRpc.sessions[sessionId];
  if (!session) return EMPTY_PI_SESSION_STATUS_SNAPSHOT;
  const snapshot: PiSessionStatusSnapshot = {
    status: session.status ?? "disconnected",
    ...(session.connectionRecovery ? { connectionRecovery: session.connectionRecovery } : {}),
    waitingForModel: Boolean(
      session.isConnected &&
      session.isRunning &&
      session.status === "running" &&
      session.liveResponse?.phase === "waiting" &&
      !session.liveResponse.compacting &&
      !session.activeQuestion &&
      !Object.values(session.liveResponse.tools).includes("executing"),
    ),
    currentModel: session.currentModel ?? null,
    contextWindow: session.currentModel ? normalizeContextWindow(session.contextWindow) : null,
    currentThinkingLevel: session.currentThinkingLevel ?? null,
    contextPct: session.contextPct === null ? null : normalizedNumber(session.contextPct),
    turnCount: normalizedNumber(session.turnCount),
    sessionCost: session.sessionCost === null ? null : normalizedNumber(session.sessionCost),
    sessionUsage: normalizeSessionUsage(session.sessionUsage),
    sessionCompactionCount: normalizeSessionCompactionCount(session.sessionCompactionCount),
    sessionUserMessageCount: normalizeSessionUserMessageCount(session.sessionUserMessageCount),
  };
  const previous = lastPiSessionStatusSnapshotsBySessionId.get(sessionId);
  if (previous && samePiSessionStatusSnapshot(previous, snapshot)) return previous;
  lastPiSessionStatusSnapshotsBySessionId.set(sessionId, snapshot);
  return snapshot;
}
