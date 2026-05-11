import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import { taskOpened } from "../slices/selectionSlice";

/**
 * Open a task by its filesystem path: finds the containing epic, dispatches
 * `taskOpened`. Replaces the inline workspace-lookup-then-dispatch pattern
 * formerly in App.tsx `sidebarHandlers.onOpenTask`.
 */
export const openTaskByPath = createAsyncThunk<void, { taskPath: string }>(
  "selection/openTaskByPath",
  async ({ taskPath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    if (!workspace) return;
    const epic = workspace.epics?.find((epic) => epic.tasks.some((task) => task.path === taskPath));
    dispatch(taskOpened({ epicId: epic?.id ?? "", taskPath }));
  },
);
