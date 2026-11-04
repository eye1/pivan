import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CleanupPolicy } from "../../shared/taskCleanup";
import { getCleanupPreferences, saveCleanupPreferences } from "../../services/taskRetention";
import { cleanupRequested, cleanupReceived, cleanupFailed } from "../slices/uiPrefsSlice";

/** One native acknowledgment projection; no localStorage, timer or retention command. */
export const applyCleanupPreferences = createAsyncThunk<void, CleanupPolicy | undefined>(
  "uiPrefs/applyCleanupPreferences",
  async (policy, { dispatch, getState, requestId }) => {
    const previous = (getState() as RootState).uiPrefs.cleanup.value;
    dispatch(cleanupRequested({ requestId, saving: policy !== undefined }));
    try {
      if (policy !== undefined && previous === null)
        throw new Error("Reload cleanup settings before saving.");
      const value =
        policy === undefined
          ? await getCleanupPreferences()
          : await saveCleanupPreferences(policy, previous!.revision);
      dispatch(cleanupReceived({ requestId, value }));
    } catch (error) {
      dispatch(cleanupFailed({ requestId, error: String(error) }));
    }
  },
  {
    // A dialog reopen/read cannot retire a pending write acknowledgment. Reads may
    // supersede older reads; request identities reject their late results.
    condition: (policy, { getState }) => {
      const current = (getState() as RootState).uiPrefs.cleanup;
      return (
        !(current.applying && current.operation === "save") &&
        (policy === undefined || !current.applying)
      );
    },
  },
);
