import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { userTaskOpened } from "./selectionSlice";

/**
 * Open a task by its filesystem path: finds the containing epic, dispatches
 * `taskOpened`. Replaces the inline workspace-lookup-then-dispatch pattern
 */
export const openTaskByPath = createAsyncThunk<void, { taskPath: string }>(
  "selection/openTaskByPath",
  async ({ taskPath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    if (!workspace) return;
    const epic = workspace.epics?.find((epic) => epic.tasks.some((task) => task.path === taskPath));
    dispatch(userTaskOpened({ epicId: epic?.id ?? "", taskPath }));
  },
);
