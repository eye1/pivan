import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  getKanbanAutoContinue,
  saveKanbanAutoContinue,
  type KanbanAutoContinueSettings,
} from "../../services/kanbanAutoContinue";
import type { RootState } from "../store";

export const applyKanbanAutoContinue = createAsyncThunk<
  KanbanAutoContinueSettings,
  KanbanAutoContinueSettings | undefined,
  { state: RootState; rejectValue: string }
>(
  "uiPrefs/applyKanbanAutoContinue",
  async (settings, { rejectWithValue }) => {
    try {
      return await (settings ? saveKanbanAutoContinue(settings) : getKanbanAutoContinue());
    } catch (error) {
      return rejectWithValue(String(error));
    }
  },
  {
    condition: (settings, { getState }) => {
      const current = getState().uiPrefs.kanbanAutoContinue;
      return !current.pending && (!settings || current.value !== null);
    },
  },
);
