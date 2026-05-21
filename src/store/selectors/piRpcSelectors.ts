import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";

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
