import { useEffect, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectLiveCockpitSessionId } from "../../../store/selectors/harnessSelectors";
import { syncEpicAssistantArtifact } from "../../../store/thunks/harnessThunks";
import { decisionLogPathForSession } from "../domain/decisionLog";

type DecisionLogInputs = Pick<
  Parameters<typeof decisionLogPathForSession>[0],
  "taskPath" | "tabs" | "epics"
>;

export function useCockpitDecisionLog({
  taskPath,
  tabs,
  epics,
}: Omit<DecisionLogInputs, "epics"> & {
  epics: DecisionLogInputs["epics"] | undefined;
}) {
  const dispatch = useAppDispatch();
  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const path = useMemo(
    () => decisionLogPathForSession({ liveCockpitSessionId, taskPath, tabs, epics: epics ?? [] }),
    [liveCockpitSessionId, taskPath, tabs, epics],
  );
  useEffect(() => {
    if (liveCockpitSessionId === null) return;
    void dispatch(
      syncEpicAssistantArtifact({ sessionId: liveCockpitSessionId, kind: "decisions", path }),
    );
  }, [dispatch, liveCockpitSessionId, path]);
  return path;
}
