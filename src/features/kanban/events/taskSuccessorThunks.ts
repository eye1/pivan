import { createAsyncThunk } from "@reduxjs/toolkit";
import { pendingTaskSuccessors, taskSuccessorOperation } from "../../../services/taskSuccessor";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import { errorReason, startFailureMessage } from "../domain/startFailure";
import type { RootState } from "../../../store/store";

export const reconcileTaskSuccessors = createAsyncThunk<boolean, { workspaceRoot: string }>(
  "kanban/reconcileSuccessors",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    let healthy = true;
    for (const request of await pendingTaskSuccessors()) {
      if (
        request.workspaceRoot !== workspaceRoot ||
        (getState() as RootState).workspace.summary?.root !== workspaceRoot
      )
        continue;
      let result = await taskSuccessorOperation(request.id, "claim");
      if (result.status === "already-consumed" || result.status === "busy") continue;
      if (result.status === "claimed") {
        let dispatched = false;
        try {
          const workspace = await scanCurrentWorkspace([request.taskPath]);
          if (
            workspace?.root !== workspaceRoot ||
            (getState() as RootState).workspace.summary?.root !== workspaceRoot
          )
            throw new Error("Workspace changed before continuation.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((task) => task.path === request.taskPath);
          if (!task) throw new Error("Successor no longer exists.");
          dispatched = true;
          await dispatch(
            startKanbanSchedulerDispatcher({
              task,
              successorRequestId: request.id,
              navigation: { stayInKanban: true },
            }),
          ).unwrap();
          result = await taskSuccessorOperation(request.id, "finish", "started");
        } catch (error) {
          const outcome = dispatched ? "uncertain" : "skipped";
          result = await taskSuccessorOperation(request.id, "finish", outcome).catch(() => ({
            status: "uncertain",
          }));
          result = { ...result, message: errorReason(error) };
        }
      }
      if (result.status !== "started") {
        healthy = false;
        dispatch(
          notificationPush({
            id: `task-successor-${request.id}`,
            type: "warning",
            message: startFailureMessage({
              taskPath: request.taskPath,
              status: result.status,
              reason: result.message,
            }),
          }),
        );
      }
    }
    return healthy;
  },
);
