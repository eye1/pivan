import { useEffect, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectLiveCockpitSessionId } from "../../../store/selectors/harnessSelectors";
import { syncEpicAssistantArtifact } from "../../../store/thunks/harnessThunks";
import { epicTracePathForSession } from "../domain/epicTrace";

type TraceInputs = Pick<
  Parameters<typeof epicTracePathForSession>[0],
  "taskPath" | "tabs" | "epics"
>;

export function useCockpitEpicTrace({
  taskPath,
  tabs,
  epics,
}: Omit<TraceInputs, "epics"> & {
  epics: TraceInputs["epics"] | undefined;
}) {
  const dispatch = useAppDispatch();
  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const path = useMemo(
    () => epicTracePathForSession({ liveCockpitSessionId, taskPath, tabs, epics: epics ?? [] }),
    [liveCockpitSessionId, taskPath, tabs, epics],
  );
  useEffect(() => {
    if (liveCockpitSessionId === null) return;
    void dispatch(
      syncEpicAssistantArtifact({ sessionId: liveCockpitSessionId, kind: "trace", path }),
    );
  }, [dispatch, liveCockpitSessionId, path]);
  return path;
}
