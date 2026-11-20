import type { AppDispatch, RootState } from "../store";
import { aiToolGroupForCall } from "../../features/cockpit/application/aiToolGroup";
import { selectPiRpcActivityLogForSession } from "../../features/session-interaction/state/piRpcSelectors";
import { cockpitAiToolInspected } from "../slices/uiPrefsSlice";

/**
 * A direct user gesture: pin the exact tool call and reveal its Tool types group, so an
 * excluded group never hides an explicitly inspected record. Unrelated groups stay as chosen.
 */
export const inspectCockpitAiTool =
  (target: { sessionId: string; sessionPath: string | null; toolId: string }) =>
  (dispatch: AppDispatch, getState: () => RootState) => {
    const toolGroup = aiToolGroupForCall(
      selectPiRpcActivityLogForSession(getState(), target.sessionId),
      target.toolId,
    );
    dispatch(cockpitAiToolInspected({ ...target, ...(toolGroup ? { toolGroup } : {}) }));
  };
