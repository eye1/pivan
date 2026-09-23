import type { RootState } from "../../../store/store";
import type { CockpitDiffSelection } from "../../../shared/cockpitFacts";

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
