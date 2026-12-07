import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

export type KanbanStartTarget = { workspaceRoot: string; taskPath: string };
export type KanbanStartFailure = KanbanStartTarget & { taskId: string; message: string };

interface KanbanStartDialogState {
  target: KanbanStartTarget | null;
  pending: boolean;
  failure: KanbanStartFailure | null;
}

const initialState: KanbanStartDialogState = { target: null, pending: false, failure: null };

export const kanbanStartDialogSlice = createSlice({
  name: "kanbanStartDialog",
  initialState,
  reducers: {
    startDialogOpened(state, action: PayloadAction<KanbanStartTarget>) {
      if (!state.pending) state.target = action.payload;
    },
    startDialogClosed(state) {
      state.target = null;
    },
    startHandedOff(state) {
      state.target = null;
      state.pending = true;
    },
    startSettled(state, action: PayloadAction<KanbanStartFailure | null>) {
      state.pending = false;
      if (action.payload) state.failure = action.payload;
    },
    startFailureDismissed(state) {
      state.failure = null;
    },
  },
});

export const {
  startDialogOpened,
  startDialogClosed,
  startHandedOff,
  startSettled,
  startFailureDismissed,
} = kanbanStartDialogSlice.actions;
