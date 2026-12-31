import type { RootState } from "../../../store/store";
import { resumePathForTab } from "../domain/resumeAvailability";
import { mergePiSessionTabs, type PiSessionTabInfo } from "../domain/shellModel";

function tabsOpenNow(state: RootState, localTabs: readonly PiSessionTabInfo[], path: string) {
  const registered = state.harness.piRpcSessionIds.flatMap((cockpitSessionId) => {
    const sessionId = state.harness.piRpcSessionIdByCockpitId[cockpitSessionId];
    return sessionId ? [{ sessionId, cockpitSessionId }] : [];
  });
  const local = localTabs.filter(
    (tab) =>
      tab.cockpitSessionId === null || state.harness.piRpcSessionIds.includes(tab.cockpitSessionId),
  );
  return mergePiSessionTabs(registered, local).filter(
    (tab) => resumePathForTab(tab, state.piRpc.sessions[tab.sessionId]?.activeSessionPath) === path,
  );
}

export function findResumeSessionOpenNow(
  state: RootState,
  localTabs: readonly PiSessionTabInfo[],
  path: string,
): string | undefined {
  const open = tabsOpenNow(state, localTabs, path);
  return (open.find((tab) => !state.piRpc.sessions[tab.sessionId]?.ended) ?? open[0])?.sessionId;
}

export function isResumeSessionOpenNow(
  state: RootState,
  localTabs: readonly PiSessionTabInfo[],
  path: string,
): boolean {
  return tabsOpenNow(state, localTabs, path).some(
    (tab) => !state.piRpc.sessions[tab.sessionId]?.ended,
  );
}
