import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

interface SelectionState {
  epicId: string | null;
  taskPath: string | null;
  browsedPath: string | null;
}

const initialState: SelectionState = {
  epicId: null,
  taskPath: null,
  browsedPath: null,
};

export const selectionSlice = createSlice({
  name: "selection",
  initialState,
  reducers: {
    recoveryIntentApplied(
      state,
      action: PayloadAction<{ epicId: string | null; taskPath: string | null }>,
    ) {
      state.epicId = action.payload.epicId;
      state.taskPath = action.payload.taskPath;
      state.browsedPath = action.payload.taskPath;
    },
    epicSelected(state, action: PayloadAction<string | null>) {
      state.epicId = action.payload === state.epicId ? null : action.payload;
    },

    taskOpened(
      state,
      action: PayloadAction<{
        epicId: string;
        taskPath: string;
        browsedPath?: string;
      }>,
    ) {
      state.epicId = action.payload.epicId;
      state.taskPath = action.payload.taskPath;
      state.browsedPath = action.payload.browsedPath ?? action.payload.taskPath;
    },

    taskBrowsed(state, action: PayloadAction<string | null>) {
      state.browsedPath = action.payload;
    },

    selectionCleared(state) {
      state.epicId = null;
      state.taskPath = null;
      state.browsedPath = null;
    },
  },
});

export const {
  epicSelected,
  taskOpened: userTaskOpened,
  selectionCleared: userSelectionCleared,
} = selectionSlice.actions;
