import { createAsyncThunk } from "@reduxjs/toolkit";
import { findTaskForPath } from "../../parsers";
import { taskOpened } from "../slices/selectionSlice";
import type { RootState } from "../store";

/**
 * Open a task by its absolute path.
 *
 * Looks up the task in the workspace, resolves the epic and task info,
 * and dispatches an atomic `selection/taskOpened` action.
 */
export const openTask = createAsyncThunk<void, string, { state: RootState }>(
  "selection/openTask",
  async (taskPath: string, { getState, dispatch }) => {
    const workspace = getState().workspace?.summary;
    if (!workspace) return;

    const match = findTaskForPath(workspace, taskPath);
    if (!match) return;

    dispatch(
      taskOpened({
        epicId: match.epic.id,
        taskPath: match.task.path,
      }),
    );
  },
);
