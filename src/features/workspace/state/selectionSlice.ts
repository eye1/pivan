import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

// Selection slice — owns what the user has selected in the sidebar:
// epic, task, and browsed path (project tree highlight).
//
// Replaces `useSelectionState` which used a per-cell reducer.
// `taskOpened` is the atomic action — epic + task + browsed are set together
// from a workspace lookup performed by the `openTask` thunk.

/** @public */
export interface SelectionState {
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
    /** Validated prior user intent, once per frontend bootstrap; never a fake toggle. */
    recoveryIntentApplied(
      state,
      action: PayloadAction<{ epicId: string | null; taskPath: string | null }>,
    ) {
      state.epicId = action.payload.epicId;
      state.taskPath = action.payload.taskPath;
      state.browsedPath = action.payload.taskPath;
    },
    /** Select or toggle an epic. Pass the same epic twice to collapse (set null).
     *  Pass null to deselect. Previously named epicToggled (T071 Phase 2). */
    epicSelected(state, action: PayloadAction<string | null>) {
      state.epicId = action.payload === state.epicId ? null : action.payload;
    },

    /** Atomically open a task: sets epic, task path, and browsed path. */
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

    /** Update the browsed path (project tree navigation). */
    taskBrowsed(state, action: PayloadAction<string | null>) {
      state.browsedPath = action.payload;
    },

    /** Clear all selection state. */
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
