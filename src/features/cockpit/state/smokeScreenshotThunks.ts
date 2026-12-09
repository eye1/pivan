import type { AppDispatch, RootState } from "../../../store/store";
import {
  smokeScreenshotSelected,
  type SmokeScreenshotSelection,
} from "../../../store/slices/uiPrefsSlice";

export const chooseSmokeScreenshot =
  (selection: SmokeScreenshotSelection & { cockpitSessionId: number }) =>
  (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState();
    const { cockpitSessionId, rpcSessionId, workspaceRoot, taskPath } = selection;
    const currentTask =
      state.sessions.byId[cockpitSessionId]?.taskPath ??
      state.harness.piRpcSessionContextByCockpitId[cockpitSessionId]?.taskPath;
    if (
      state.harness.liveCockpitSessionId !== cockpitSessionId ||
      !state.harness.piRpcSessionIds.includes(cockpitSessionId) ||
      state.harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== rpcSessionId ||
      state.workspace.summary?.root !== workspaceRoot ||
      currentTask !== taskPath
    )
      return;
    dispatch(smokeScreenshotSelected(selection));
  };
