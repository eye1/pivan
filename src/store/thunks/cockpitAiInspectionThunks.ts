import type { AppDispatch, RootState } from "../store";
import { aiToolGroupForCall } from "../../features/cockpit/domain/aiToolGroup";
import { selectPiRpcActivityLogForSession } from "../../features/session-interaction/state/piRpcSelectors";
import { cockpitAiToolInspected } from "../slices/uiPrefsSlice";

export const inspectCockpitAiTool =
  (target: { sessionId: string; sessionPath: string | null; toolId: string }) =>
  (dispatch: AppDispatch, getState: () => RootState) => {
    const toolGroup = aiToolGroupForCall(
      selectPiRpcActivityLogForSession(getState(), target.sessionId),
      target.toolId,
    );
    dispatch(cockpitAiToolInspected({ ...target, ...(toolGroup ? { toolGroup } : {}) }));
  };
