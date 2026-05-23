import { createAsyncThunk } from "@reduxjs/toolkit";
import { autoCommitSet, workspaceErrorSet } from "../slices/uiPrefsSlice";

// persistAutoCommitPref — auto-commit is GUI-owned state.
// The preference is persisted by uiPrefsSlice to localStorage; hooks/CLI no longer
// consume a workspace-level settings file.
export const persistAutoCommitPref = createAsyncThunk<void, boolean>(
  "autocommit/persist",
  async (nextValue, { dispatch }) => {
    dispatch(autoCommitSet(nextValue));
    dispatch(workspaceErrorSet(null));
  },
);
