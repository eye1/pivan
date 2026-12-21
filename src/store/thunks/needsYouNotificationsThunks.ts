import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  readNeedsYouNotifications,
  saveNeedsYouNotifications,
} from "../../services/needsYouNotifications";
import type { RootState } from "../store";

export const applyNeedsYouNotifications = createAsyncThunk<
  boolean,
  boolean | undefined,
  { state: RootState; rejectValue: string }
>(
  "uiPrefs/applyNeedsYouNotifications",
  async (enabled, { rejectWithValue }) => {
    try {
      return await (enabled === undefined
        ? readNeedsYouNotifications()
        : saveNeedsYouNotifications(enabled));
    } catch (error) {
      return rejectWithValue(String(error));
    }
  },
  {
    condition: (enabled, { getState }) => {
      const current = getState().uiPrefs.needsYouNotifications;
      return !current.pending && (enabled === undefined || current.value !== null);
    },
  },
);
