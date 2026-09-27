import { nanoid } from "@reduxjs/toolkit";
import { checkWorkspaceTemplateDrift } from "../../../services/workspace";
import type { AppDispatch, RootState } from "../../../store/store";
import { workspaceDriftSlice } from "./workspaceDriftSlice";

export const recheckWorkspaceDrift =
  () => async (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState();
    const { root, lifetime, status } = state.workspaceDrift;
    if (!root || !lifetime || root !== state.workspace.summary?.root || status === "checking")
      return;
    const requestId = nanoid();
    dispatch(workspaceDriftSlice.actions.checkStarted({ lifetime, requestId }));
    try {
      const check = await checkWorkspaceTemplateDrift(root);
      if (!check || check.id !== "workspace-template")
        throw new Error("Workspace template result unavailable");
      dispatch(
        workspaceDriftSlice.actions.checkCompleted({
          requestId,
          check,
          checkedAt: new Date().toISOString(),
        }),
      );
    } catch (error) {
      dispatch(
        workspaceDriftSlice.actions.checkFailed({
          requestId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };
