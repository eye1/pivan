import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

// ---------------------------------------------------------------------------
// Selection slice — owns what the user has selected in the sidebar:
// epic, task, and browsed path (project tree highlight).
//
// Replaces `useSelectionState` which used a per-cell reducer.
// `taskOpened` is the atomic action — epic + task + browsed are set together
// from a workspace lookup performed by the `openTask` thunk.
// ---------------------------------------------------------------------------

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
    /** Toggle an epic open/closed in the sidebar task list. */
    epicToggled(state, action: PayloadAction<string>) {
      state.epicId = state.epicId === action.payload ? null : action.payload;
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
  extraReducers: (builder) => {
    // When workspace reloads, clear stale selections that may no longer exist.
    builder.addCase("workspace/loaded", () => {
      // Selection may point to paths that no longer exist — consumer
      // (a selector or component) should validate against current workspace.
      // The workspace/loaded listener in App.tsx handles re-validation.
    });
  },
});

export const {
  epicToggled,
  taskOpened,
  taskBrowsed,
  selectionCleared,
} = selectionSlice.actions;
