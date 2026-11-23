import type { RootState } from "../../../store/store";
import { openResumeSessionPaths } from "../domain/resumeAvailability";
import { mergePiSessionTabs, type PiSessionTabInfo } from "../domain/shellModel";

/**
 * Current open-tab membership at an async launch boundary, from the store plus the
 * shell's latest local tabs. Registration may arrive in the same microtask as path
 * resolution, before React commits; pending local tabs stay shell-owned and removed
 * registered tabs must not linger.
 */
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
