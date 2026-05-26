import { createSelector } from "@reduxjs/toolkit";
import { diffRecordToPiRpcDiffPayload } from "../../lib/diffRecords";
import type { RootState } from "../store";
import type { PiRpcActivityEntry } from "../slices/piRpcSlice";

const selectPiRpcSessions = (s: RootState) => s.piRpc.sessions;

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

export function selectPiRpcActivityLogForSession(
  state: RootState,
  sessionId: string | null,
): PiRpcActivityEntry[] {
  if (!sessionId) return [];
  const log = state.piRpc.sessions[sessionId]?.activityLog ?? [];
  if (log.length === 0) return log;

  let changed = false;
  const hydrated = log.map((entry) => {
    if (entry.type !== "tool-result" || !entry.diffRecordId || entry.diffPayload) return entry;
    const record = state.diffRecords.byId[entry.diffRecordId];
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
