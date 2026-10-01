import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskStarts, taskStartOperation } from "../../../services/taskStart";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import type { RootState } from "../../../store/store";

/** Native owns start/continuation. Script checks never enter this launch lane. */
export const reconcileTaskStarts = createAsyncThunk<void, { workspaceRoot: string }>(
  "kanban/reconcileTaskStarts",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    for (const request of await pendingTaskStarts()) {
      if (
        request.workspaceRoot !== workspaceRoot ||
        (getState() as RootState).workspace.summary?.root !== workspaceRoot
      )
        continue;
      if (request.kind && !["start", "continue"].includes(request.kind)) {
        dispatch(
          notificationPush({
            id: `task-start-${request.id}`,
            type: "warning",
            message:
              "Historical check/recovery request is read-only; no native claim or launch was attempted.",
          }),
        );
        continue;
      }
      const operationLabel =
        request.kind === "continue" ? "Same-worker continuation" : "Task start";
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
          result = { ...result, message: formatError(error, "requested task start") };
        }
      }
      if (result.status !== "started")
        dispatch(
          notificationPush({
            id: `task-start-${request.id}`,
            type: "warning",
            message: `${operationLabel} ${result.status}. ${result.message ?? "Inspect retained request/target session evidence; never blindly retry."}`,
          }),
        );
    }
  },
);
