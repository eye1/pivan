import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import { getWorkspaceAutoSync, setWorkspaceAutoSync } from "../../services/git";
import {
  workspaceAutoSyncRequested,
  workspaceAutoSyncReceived,
  workspaceAutoSyncFailed,
} from "../slices/uiPrefsSlice";

/** Native persistence is authoritative. Request identity rejects late workspace results. */
export const applyWorkspaceAutoSync = createAsyncThunk<void, boolean | undefined>(
  "uiPrefs/applyWorkspaceAutoSync",
  async (enabled, { dispatch, getState, requestId }) => {
    const root = (getState() as RootState).workspace.summary?.root ?? null;
    dispatch(workspaceAutoSyncRequested({ root, requestId }));
    try {
      const value = !root
        ? null
        : enabled === undefined
          ? await getWorkspaceAutoSync(root)
          : await setWorkspaceAutoSync(root, enabled);
      if ((getState() as RootState).workspace.summary?.root !== root && root !== null) return;
      dispatch(workspaceAutoSyncReceived({ requestId, value }));
    } catch (error) {
      if ((getState() as RootState).workspace.summary?.root !== root && root !== null) return;
      dispatch(workspaceAutoSyncFailed({ requestId, error: String(error) }));
    }
  },
);
