import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskSuccessors, taskSuccessorOperation } from "../../../services/taskSuccessor";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import type { RootState } from "../../../store/store";

/** App lifetime, not predecessor/creator session lifetime. Native ledger owns replay. */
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
      if (result.status === "already-consumed") continue;
      if (result.status === "claimed") {
        try {
          const workspace = await scanCurrentWorkspace();
          if (
            workspace?.root !== workspaceRoot ||
            (getState() as RootState).workspace.summary?.root !== workspaceRoot
          )
            throw new Error("Workspace changed before continuation.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((task) => task.path === request.taskPath);
          if (!task) throw new Error("Successor no longer exists.");
          const prefs = (getState() as RootState).uiPrefs;
          await dispatch(
            startKanbanSchedulerDispatcher({
              task,
              successorRequestId: request.id,
              hitlGates: task.kanban?.hitlGates ?? {
                qaManualSmoke: prefs.defaultKanbanQaSmokeGate,
                reviewPr: prefs.defaultKanbanReviewPrGate,
                deployRelease: prefs.defaultKanbanDeployReleaseGate,
              },
              navigation: { stayInKanban: true },
            }),
          ).unwrap();
          result = await taskSuccessorOperation(request.id, "finish", "started");
        } catch (error) {
          result = await taskSuccessorOperation(request.id, "finish", "uncertain").catch(() => ({
            status: "uncertain",
          }));
          result = { ...result, message: formatError(error, "start successor") };
        }
      }
      if (result.status !== "started") {
        healthy = false;
        dispatch(
          notificationPush({
            id: `task-successor-${request.id}`,
            type: "warning",
            message: `${request.taskPath}: successor ${result.status}. ${result.message ?? "Inspect retained Kanban/session evidence; use Resume, never blindly retry."}`,
          }),
        );
      }
    }
    return healthy;
  },
);
