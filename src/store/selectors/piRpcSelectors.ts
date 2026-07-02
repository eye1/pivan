import { createSelector } from "@reduxjs/toolkit";
import { diffRecordToPiRpcDiffPayload } from "../../lib/diffRecords";
import type { RootState } from "../store";
import type { PiRpcActivityEntry } from "../slices/piRpcSlice";

const selectPiRpcSessions = (s: RootState) => s.piRpc.sessions;
const EMPTY_ACTIVITY_LOG: PiRpcActivityEntry[] = [];

type PiStatusMap = Record<string, string>;

let lastPiStatuses: PiStatusMap | null = null;

function samePiStatusMap(a: PiStatusMap, b: PiStatusMap): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

/**
 * Memoized: maps each piRpc session to its status string.
 * Returns the same reference unless session statuses actually change.
 */
export const selectPiStatuses = createSelector(
  [selectPiRpcSessions],
  (sessions): Record<string, string> => {
    const map: PiStatusMap = {};
    for (const [sid, session] of Object.entries(sessions)) {
      map[sid] = session.status;
    }
    if (lastPiStatuses && samePiStatusMap(lastPiStatuses, map)) {
      return lastPiStatuses;
    }
    lastPiStatuses = map;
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
