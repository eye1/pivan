import { createAsyncThunk } from "@reduxjs/toolkit";
import type { TaskSummary } from "../../types";
import {
  createWorkspaceFile,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../services/workspace";
import {
  buildKanbanTransitionFiles,
  type KanbanTransitionRequest,
} from "../../lib/kanbanTransition";
import { formatError } from "../../lib/format";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
import { refreshWorkspaceSummary } from "./workspaceThunks";

function formatTimestamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function versionFilePath(task: TaskSummary, fileName: string) {
  if (!task.latestVersion) {
    throw new Error(`Task ${task.id} has no active version folder.`);
  }
  return `${task.path}/${task.latestVersion}/${fileName}`;
}

async function readOptionalWorkspaceFile(path: string) {
  try {
    return await readWorkspaceFile(path);
  } catch {
    return null;
  }
}

export const applyKanbanTransition = createAsyncThunk<
  void,
  { task: TaskSummary; request: KanbanTransitionRequest }
>("kanban/applyTransition", async ({ task, request }, { dispatch, rejectWithValue }) => {
  try {
    const kanbanPath = versionFilePath(task, "kanban.md");
    const tracePath = versionFilePath(task, "trace.md");
    const existingKanbanContent = await readOptionalWorkspaceFile(kanbanPath);
    const existingTraceContent = await readWorkspaceFile(tracePath);
    const built = buildKanbanTransitionFiles({
      task,
      metadata: task.kanban ?? null,
      existingKanbanContent,
      existingTraceContent,
      request,
      timestamp: formatTimestamp(),
    });

    if (existingKanbanContent === null) {
      await createWorkspaceFile(
        `${task.path}/${task.latestVersion}`,
        "kanban.md",
        built.kanbanContent,
      );
    } else {
      await writeWorkspaceFile(kanbanPath, built.kanbanContent);
    }
    await writeWorkspaceFile(tracePath, built.traceContent);
    await dispatch(refreshWorkspaceSummary()).unwrap();
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    const message = formatError(error, "apply Kanban transition");
    dispatch(workspaceErrorSet(message));
    return rejectWithValue(message);
  }
});
