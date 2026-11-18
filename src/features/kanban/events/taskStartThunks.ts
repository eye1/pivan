import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskStarts, taskStartOperation } from "../../../services/taskStart";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import type { RootState } from "../../../store/store";

/** App-owned reconciliation; the caller stays active and navigation never changes. */
export const reconcileTaskStarts = createAsyncThunk<boolean, { workspaceRoot: string }>(
  "kanban/reconcileTaskStarts",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    let healthy = true;
    for (const request of await pendingTaskStarts()) {
      if (
        request.workspaceRoot !== workspaceRoot ||
        (getState() as RootState).workspace.summary?.root !== workspaceRoot
      )
        continue;
      const claim = { sessionId: request.rpcSessionId, requestId: request.id };
      let result = await taskStartOperation(claim, "claim");
      if (result.status === "already-consumed" || result.status === "applied") continue;
      if (result.status === "claimed") {
        try {
          const workspace = await scanCurrentWorkspace();
          if (
            workspace?.root !== workspaceRoot ||
            (getState() as RootState).workspace.summary?.root !== workspaceRoot
          )
            throw new Error("Workspace changed before requested start.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((task) => task.path === result.taskPath);
          if (!task) throw new Error("Requested task no longer exists.");
          const prefs = (getState() as RootState).uiPrefs;
          await dispatch(
            startKanbanSchedulerDispatcher({
              task,
              taskStartClaim: claim,
              hitlGates: task.kanban?.hitlGates ?? {
                qaManualSmoke: prefs.defaultKanbanQaSmokeGate,
                reviewPr: prefs.defaultKanbanReviewPrGate,
                deployRelease: prefs.defaultKanbanDeployReleaseGate,
              },
              navigation: { stayInKanban: true },
            }),
          ).unwrap();
          result = await taskStartOperation(claim, "finish", "started");
        } catch (error) {
          result = await taskStartOperation(claim, "finish", "uncertain").catch(() => ({
            status: "uncertain",
          }));
          // The dispatcher rejects with display-ready text. Do not wrap it again.
          result = {
            ...result,
            message: typeof error === "string" ? error : formatError(error, "start requested task"),
          };
        }
      }
      if (result.status !== "started") {
        healthy = false;
        dispatch(
          notificationPush({
            id: `task-start-${request.id}`,
            type: "warning",
            message: `Task start ${result.status}. ${result.message ?? "Inspect retained request/target session evidence; never blindly retry."}`,
          }),
        );
      }
    }
    return healthy;
  },
);
