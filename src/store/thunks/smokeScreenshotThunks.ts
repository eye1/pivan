import type { AppDispatch, RootState } from "../store";
import { smokeScreenshotSelected, type SmokeScreenshotSelection } from "../slices/uiPrefsSlice";

/** A synchronous user gesture, never called by metadata/image completion effects. */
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
