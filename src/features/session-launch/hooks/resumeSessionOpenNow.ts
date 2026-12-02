import type { RootState } from "../../../store/store";
import { openResumeSessionPaths } from "../domain/resumeAvailability";
import { mergePiSessionTabs, type PiSessionTabInfo } from "../domain/shellModel";

export function isResumeSessionOpenNow(
  state: RootState,
  localTabs: readonly PiSessionTabInfo[],
  path: string,
): boolean {
  const registered = state.harness.piRpcSessionIds.flatMap((cockpitSessionId) => {
    const sessionId = state.harness.piRpcSessionIdByCockpitId[cockpitSessionId];
    return sessionId ? [{ sessionId, cockpitSessionId }] : [];
  });
  const local = localTabs.filter(
    (tab) =>
      tab.cockpitSessionId === null || state.harness.piRpcSessionIds.includes(tab.cockpitSessionId),
  );
  return openResumeSessionPaths(mergePiSessionTabs(registered, local), state.piRpc.sessions).has(
    path,
  );
}
