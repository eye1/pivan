import type { RootState } from "../store";
import type { CockpitDiffSelection, ReviewComment } from "../../types";


export const selectSessionsById = (s: RootState) => s.sessions.byId;
export const selectSession = (sessionId: number) => (s: RootState) => s.sessions.byId[sessionId] ?? null;


function liveSid(s: RootState): number | null {
  return s.harness.liveTerminalSessionId;
}

export const selectLiveSession = (s: RootState) => {
  const sid = liveSid(s);
  return sid !== null ? (s.sessions.byId[sid] ?? null) : null;
};

export const selectCockpitDiffSelection = (s: RootState): CockpitDiffSelection | null =>
  selectLiveSession(s)?.cockpitDiffSelection ?? null;

export const selectLiveDiffEnabled = (s: RootState): boolean =>
  selectLiveSession(s)?.liveDiffEnabled ?? false;


export const selectCommentsForLiveSession = (s: RootState): ReviewComment[] =>
  selectLiveSession(s)?.reviewComments ?? [];

export const selectCommentsForTurn =
  (turnId: string | null) =>
  (s: RootState): ReviewComment[] => {
    if (!turnId) return [];
    return selectCommentsForLiveSession(s).filter((c) => c.turnId === turnId);
  };

export const selectOverallForTurn =
  (turnId: string | null) =>
  (s: RootState): string => {
    if (!turnId) return "";
    const live = selectLiveSession(s);
    if (!live) return "";
    return live.overallByTurn[turnId] ?? "";
  };


export const selectOverallByTurnForLiveSession = (s: RootState): Record<string, string> => {
  const sid = liveSid(s);
  if (sid === null) return {};
  return s.sessions.byId[sid]?.overallByTurn ?? {};
};

export const selectSessionTaskPath =
  (sessionId: number) =>
  (s: RootState): string | null =>
    s.sessions.byId[sessionId]?.taskPath ?? null;
