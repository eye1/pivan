import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskReady, taskReadyOperation } from "../../../services/taskReady";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import { scanCurrentWorkspace } from "../../../services/workspace";
import type { RootState } from "../../../store/store";

/** Native retained claims are authoritative; this consumer never projects UI navigation intent. */
export const reconcileTaskReady = createAsyncThunk<
  void,
  { rpcSessionId: string; excluded?: string[] }
>(
  "guidedTaskCreation/reconcileReady",
  async ({ rpcSessionId, excluded }, { dispatch, getState }) => {
    const requests = await pendingTaskReady(rpcSessionId);
    for (const request of requests) {
      if (excluded?.includes(request.eventId)) continue;
      if ((getState() as RootState).workspace.summary?.root !== request.workspaceRoot) continue;
      const claim = await taskReadyOperation(rpcSessionId, request.eventId, "claim");
      if (claim.status === "already-consumed") continue;
      let result = claim;
      if (claim.status === "claimed") {
        try {
          const workspace = await scanCurrentWorkspace();
          if (
            workspace?.root !== request.workspaceRoot ||
            (getState() as RootState).workspace.summary?.root !== request.workspaceRoot
          )
            throw new Error("Workspace changed.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((candidate) => candidate.path === `${request.workspaceRoot}/${request.taskPath}`);
          if (!task) throw new Error("Created ticket is no longer visible.");
          const prefs = (getState() as RootState).uiPrefs;
          await dispatch(
            startKanbanSchedulerDispatcher({
              task,
              guidedReady: { rpcSessionId, eventId: request.eventId },
              sessionOverrides: claim.implementationOverrides,
              hitlGates: task.kanban?.hitlGates ?? {
                qaManualSmoke: prefs.defaultKanbanQaSmokeGate,
                reviewPr: prefs.defaultKanbanReviewPrGate,
                deployRelease: prefs.defaultKanbanDeployReleaseGate,
              },
              navigation: { stayInKanban: true },
            }),
          ).unwrap();
          result = await taskReadyOperation(rpcSessionId, request.eventId, "finish", "started");
        } catch (error) {
          result = await taskReadyOperation(
            rpcSessionId,
            request.eventId,
            "finish",
            "uncertain",
          ).catch(() => ({ status: "uncertain", message: "Origin disconnected during handoff." }));
          result = {
            ...result,
            message: `${formatError(error, "start implementation")}. ${result.message ?? "Inspect Kanban before manual recovery."}`,
          };
        }
      }
      if (result.status !== "started") {
        dispatch(
          notificationPush({
            id: `task-ready-${request.eventId}`,
            type: "warning",
            message: `${request.taskPath}: autostart ${result.status}. ${result.message ?? "Implementation started in a separate background session."}`,
          }),
        );
      }
    }
  },
);
