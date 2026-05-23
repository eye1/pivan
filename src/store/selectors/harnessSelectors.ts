import type { RootState } from "../store";
import type { SessionActivity } from "../../types";

export const selectLiveTerminalSessionId = (s: RootState) => s.harness.liveTerminalSessionId;
export const selectLivePiRpcSessionId = (s: RootState): string | null => {
  const sid = s.harness.liveTerminalSessionId;
  if (sid === null) return null;
  return s.harness.piRpcSessionIdByBridgeId?.[sid] ?? null;
};

const selectCurrentSessionActivity = (s: RootState): SessionActivity | null => {
  const sid = s.harness.liveTerminalSessionId;
  if (sid === null) return null;
  return s.harness.sessionActivity[sid] ?? null;
};

export const selectEditingNowPath = (s: RootState): string | null =>
  selectCurrentSessionActivity(s)?.editingNowPath ?? null;

const EMPTY_TURNS: never[] = [];
export const selectTurns = (s: RootState) => selectCurrentSessionActivity(s)?.turns ?? EMPTY_TURNS;
