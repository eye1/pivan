import type { RootState } from "../store";
import type { SessionActivity } from "../../types";

export const selectLiveCockpitSessionId = (s: RootState) => s.harness.liveCockpitSessionId;
export const selectLivePiRpcSessionId = (s: RootState): string | null => {
  const sid = s.harness.liveCockpitSessionId;
  if (sid === null) return null;
  return s.harness.piRpcSessionIdByCockpitId?.[sid] ?? null;
};

const selectCurrentSessionActivity = (s: RootState): SessionActivity | null => {
  const sid = s.harness.liveCockpitSessionId;
  if (sid === null) return null;
  return s.harness.sessionActivity[sid] ?? null;
};

export const selectEditingNowPath = (s: RootState): string | null =>
  selectCurrentSessionActivity(s)?.editingNowPath ?? null;

const EMPTY_TURNS: never[] = [];
export const selectTurns = (s: RootState) => selectCurrentSessionActivity(s)?.turns ?? EMPTY_TURNS;
