import type { RootState } from "../store";
import type { AgentStatus, SessionActivity } from "../../types";

export const selectSessionStatuses = (s: RootState) => s.harness.sessionStatuses;
export const selectSessionActivity = (s: RootState) => s.harness.sessionActivity;
export const selectActiveTerminalSessionId = (s: RootState) => s.harness.activeTerminalSessionId;
export const selectLiveTerminalSessionId = (s: RootState) => s.harness.liveTerminalSessionId;

export const selectSessionStatus =
  (sessionId: number) =>
  (s: RootState): AgentStatus =>
    s.harness.sessionStatuses[sessionId] ?? "unknown";

export const selectCurrentSessionActivity = (s: RootState): SessionActivity | null => {
  const sid = s.harness.liveTerminalSessionId;
  if (sid === null) return null;
  return s.harness.sessionActivity[sid] ?? null;
};

export const selectEditingNowPath = (s: RootState): string | null =>
  selectCurrentSessionActivity(s)?.editingNowPath ?? null;

const EMPTY_TURNS: never[] = [];
export const selectTurns = (s: RootState) => selectCurrentSessionActivity(s)?.turns ?? EMPTY_TURNS;

export const selectTerminalSessions = (s: RootState) => s.harness.sessionsList;
