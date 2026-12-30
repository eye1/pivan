import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { syncEpicAssistantArtifact } from "../../../store/thunks/harnessThunks";

export function useCockpitEpicBrief(root: string | null, taskPath: string | null) {
  const dispatch = useAppDispatch();
  const cockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const rpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const path = useAppSelector((state) => {
    const session = rpcSessionId ? state.piRpc.sessions[rpcSessionId] : undefined;
    const linked = session?.linkedBriefPath;
    return !taskPath && root && session?.isConnected && linked?.startsWith(`${root}/epics/`)
      ? linked
      : null;
  });
  const active = useAppSelector(
    (state) =>
      state.uiPrefs.activeCockpitRailPanel === "brief" &&
      rpcSessionId !== null &&
      state.uiPrefs.epicBriefPanelOwner === rpcSessionId,
  );
  const openQuestions = useAppSelector((state) =>
    path && rpcSessionId ? state.piRpc.sessions[rpcSessionId]?.openQuestions : undefined,
  );
  const artifact = useAppSelector((state) =>
    cockpitSessionId === null ? undefined : state.sessions.byId[cockpitSessionId]?.cockpitBrief,
  );
  const boundPath = artifact?.path ?? null;
  useEffect(() => {
    if (cockpitSessionId === null || path === boundPath) return;
    void dispatch(syncEpicAssistantArtifact({ sessionId: cockpitSessionId, kind: "brief", path }));
  }, [boundPath, cockpitSessionId, dispatch, path]);

  const read = artifact?.path === path ? artifact?.read : undefined;
  return {
    rpcSessionId,
    active,
    path,
    openQuestions,
    content: read?.content ?? null,
    error: read?.error ?? null,
    missing: read?.content === null && read.error === null,
  };
}
