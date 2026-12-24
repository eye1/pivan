import { useEffect, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { userEpicBriefSelected } from "../../../store/slices/uiPrefsSlice";
import { syncEpicAssistantArtifact } from "../../../store/thunks/harnessThunks";
import { briefAccessesInDirectory, chooseEpicBrief } from "../domain/epicBrief";
import { epicFolderForSession } from "../domain/epicTrace";

type EpicSessionInputs = Omit<Parameters<typeof epicFolderForSession>[0], "liveCockpitSessionId">;

export function useCockpitEpicBrief(root: string | null, inputs: EpicSessionInputs) {
  const dispatch = useAppDispatch();
  const cockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const rpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const accesses = useAppSelector((state) => {
    const session = rpcSessionId ? state.piRpc.sessions[rpcSessionId] : undefined;
    return session?.isConnected ? session.briefAccesses : undefined;
  });
  const active = useAppSelector(
    (state) =>
      state.uiPrefs.activeCockpitRailPanel === "brief" &&
      rpcSessionId !== null &&
      state.uiPrefs.epicBriefPanelOwner === rpcSessionId,
  );
  const picked = useAppSelector((state) => {
    const choice =
      cockpitSessionId === null ? undefined : state.uiPrefs.epicBriefBySession[cockpitSessionId];
    return choice && choice.rpcSessionId === rpcSessionId ? choice.path : undefined;
  });
  const artifact = useAppSelector((state) =>
    cockpitSessionId === null ? undefined : state.sessions.byId[cockpitSessionId]?.cockpitBrief,
  );
  const epic = epicFolderForSession({ ...inputs, liveCockpitSessionId: cockpitSessionId });
  const directory = epic && root && epic.startsWith(`${root}/epics/`) ? `${epic}/briefs` : null;
  const candidates = useMemo(
    () => (directory && accesses ? briefAccessesInDirectory(accesses, directory) : []),
    [accesses, directory],
  );
  const path = chooseEpicBrief(candidates, picked);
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
    options: candidates.map((entry) => entry.path),
    content: read?.content ?? null,
    error: read?.error ?? null,
    missing: read?.content === null && read.error === null,
    select: (next: string) => {
      if (
        cockpitSessionId !== null &&
        rpcSessionId &&
        candidates.some((entry) => entry.path === next)
      )
        dispatch(userEpicBriefSelected({ cockpitSessionId, rpcSessionId, path: next }));
    },
  };
}
