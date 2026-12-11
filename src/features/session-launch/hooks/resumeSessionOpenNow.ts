import type { RootState } from "../../../store/store";
import { resumePathForTab } from "../domain/resumeAvailability";
import { mergePiSessionTabs, type PiSessionTabInfo } from "../domain/shellModel";

export function findResumeSessionOpenNow(
  state: RootState,
  localTabs: readonly PiSessionTabInfo[],
  path: string,
): string | undefined {
  const registered = state.harness.piRpcSessionIds.flatMap((cockpitSessionId) => {
    const sessionId = state.harness.piRpcSessionIdByCockpitId[cockpitSessionId];
    return sessionId ? [{ sessionId, cockpitSessionId }] : [];
  });
  const local = localTabs.filter(
    (tab) =>
      tab.cockpitSessionId === null || state.harness.piRpcSessionIds.includes(tab.cockpitSessionId),
  );
  return mergePiSessionTabs(registered, local).find(
    (tab) => resumePathForTab(tab, state.piRpc.sessions[tab.sessionId]?.activeSessionPath) === path,
  )?.sessionId;
}

export function isResumeSessionOpenNow(
  state: RootState,
  localTabs: readonly PiSessionTabInfo[],
  path: string,
): boolean {
  return findResumeSessionOpenNow(state, localTabs, path) !== undefined;
}
