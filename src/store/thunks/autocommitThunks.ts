import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import { joinPath } from "../../parsers";
import { createWorkspaceFile, writeWorkspaceFile } from "../../services/workspace";
import { autoCommitSet, workspaceErrorSet } from "../slices/uiPrefsSlice";

const SETTINGS_FILE = ".repohub-gui-settings.json";

function settingsPath(workspaceRoot: string) {
  return joinPath(workspaceRoot, SETTINGS_FILE);
}

// ---------------------------------------------------------------------------
// persistAutoCommitPref — write auto-commit preference to disk and store.
// Reverts on failure.
// ---------------------------------------------------------------------------

export const persistAutoCommitPref = createAsyncThunk<
  void,
  boolean
>("autocommit/persist", async (nextValue, { dispatch, getState }) => {
  const state = getState() as RootState;
  const workspaceRoot = state.workspace.summary?.root ?? null;
  if (!workspaceRoot) return;

  const previousValue = state.uiPrefs.autoCommitEnabled;
  const path = settingsPath(workspaceRoot);
  const content = `${JSON.stringify({ autoCommitEnabled: nextValue }, null, 2)}\n`;
  dispatch(autoCommitSet(nextValue));
  try {
    await writeWorkspaceFile(path, content);
    dispatch(workspaceErrorSet(null));
  } catch {
    try {
      await createWorkspaceFile(workspaceRoot, SETTINGS_FILE, content);
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(autoCommitSet(previousValue));
      dispatch(workspaceErrorSet(
        `Failed to persist auto-commit mode: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }
});
