import type { RootState } from "../store";
import type { CockpitDiffSelection, ReviewComment } from "../../types";

function liveSid(s: RootState): number | null {
  return s.harness.liveCockpitSessionId;
}

const selectLiveSession = (s: RootState) => {
  const sid = liveSid(s);
  return sid !== null ? (s.sessions.byId[sid] ?? null) : null;
};

export const selectCockpitDiffSelection = (s: RootState): CockpitDiffSelection | null =>
  selectLiveSession(s)?.cockpitDiffSelection ?? null;

export const selectCockpitFollowLatest = (s: RootState): boolean =>
  selectLiveSession(s)?.cockpitFollowLatest ?? true;

export const selectCommentsForLiveSession = (s: RootState): ReviewComment[] =>
  selectLiveSession(s)?.reviewComments ?? [];

export const selectOverallByTurnForLiveSession = (s: RootState): Record<string, string> => {
  const sid = liveSid(s);
  if (sid === null) return {};
  return s.sessions.byId[sid]?.overallByTurn ?? {};
};
