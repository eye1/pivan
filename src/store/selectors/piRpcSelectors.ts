import { createSelector } from "@reduxjs/toolkit";
import { diffRecordToPiRpcDiffPayload } from "../../lib/diffRecords";
import { deriveSessionObservability } from "../../lib/piRpcSessionObservability";
import type { RootState } from "../store";
import type { PiRpcActivityEntry } from "../slices/piRpcSlice";
import { selectLivePiRpcSessionId } from "./harnessSelectors";

const selectPiRpcSessions = (s: RootState) => s.piRpc.sessions;
const EMPTY_ACTIVITY_LOG: PiRpcActivityEntry[] = [];

/**
 * Memoized: maps each piRpc session to its status string.
 * Returns the same reference unless session statuses actually change.
 */
export const selectPiStatuses = createSelector(
  [selectPiRpcSessions],
  (sessions): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const [sid, session] of Object.entries(sessions)) {
      map[sid] = session.status;
    }
    return map;
  },
);

function hydratePiRpcActivityLog(
  log: PiRpcActivityEntry[],
  byDiffRecordId: RootState["diffRecords"]["byId"],
): PiRpcActivityEntry[] {
  if (log.length === 0) return log;

  let changed = false;
  const hydrated = log.map((entry) => {
    if (entry.type !== "tool-result" || !entry.diffRecordId || entry.diffPayload) return entry;
    const record = byDiffRecordId[entry.diffRecordId];
    if (!record) return entry;
    changed = true;
    return {
      ...entry,
      diffPayload: diffRecordToPiRpcDiffPayload(record),
      filePath: entry.filePath ?? record.path,
      toolName: entry.toolName ?? record.toolName,
    };
  });

  return changed ? hydrated : log;
}

function activityLogForSession(state: RootState, sessionId: string | null): PiRpcActivityEntry[] {
  if (!sessionId) return EMPTY_ACTIVITY_LOG;
  return state.piRpc.sessions[sessionId]?.activityLog ?? EMPTY_ACTIVITY_LOG;
}

export function selectPiRpcActivityLogForSession(
  state: RootState,
  sessionId: string | null,
): PiRpcActivityEntry[] {
  return hydratePiRpcActivityLog(activityLogForSession(state, sessionId), state.diffRecords.byId);
}

export const selectLivePiRpcSessionObservability = createSelector(
  [
    selectLivePiRpcSessionId,
    selectPiRpcSessions,
    (state: RootState) => state.diffRecords.byId,
    (state: RootState) => state.workspace.summary?.root ?? null,
  ],
  (sessionId, sessions, byDiffRecordId, workspaceRoot) => {
    const activityLog = sessionId
      ? (sessions[sessionId]?.activityLog ?? EMPTY_ACTIVITY_LOG)
      : EMPTY_ACTIVITY_LOG;
    return deriveSessionObservability(
      hydratePiRpcActivityLog(activityLog, byDiffRecordId),
      workspaceRoot,
    );
  },
);

export const selectLiveSessionReadFiles = createSelector(
  [selectLivePiRpcSessionObservability],
  (observability) => observability.readFiles,
);

export const selectLiveSessionCounters = createSelector(
  [selectLivePiRpcSessionObservability],
  (observability) => observability.counters,
);
