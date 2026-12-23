import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskReady, taskReadyOperation } from "../../../services/taskReady";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import { scanCurrentWorkspace } from "../../../services/workspace";
import type { RootState } from "../../../store/store";
import { evaluateDispatcherEligibility } from "../domain/index";

export const reconcileTaskReady = createAsyncThunk<
  void,
  { rpcSessionId: string; excluded?: string[]; onIdle?: boolean }
>(
  "guidedTaskCreation/reconcileReady",
  async ({ rpcSessionId, excluded, onIdle = false }, { dispatch, getState }) => {
    const requests = await pendingTaskReady(rpcSessionId, onIdle);
    for (const request of requests) {
      if (excluded?.includes(request.eventId)) continue;
      const inWorkspace = () =>
        (getState() as RootState).workspace.summary?.root === request.workspaceRoot;
      if (!inWorkspace()) continue;
      const taskPath = `${request.workspaceRoot}/${request.taskPath}`;
      const lostConsent = request.lostConsent === true;
      if (lostConsent && !onIdle) continue;
      const produce = onIdle && request.needsProduction === true;
      if (produce || lostConsent) {
        const workspace = await scanCurrentWorkspace([taskPath]);
        if (workspace?.root !== request.workspaceRoot || !inWorkspace()) continue;
        const task = workspace.epics
          .flatMap((epic) => epic.tasks)
          .find((candidate) => candidate.path === taskPath);
        if (!task || !evaluateDispatcherEligibility(task, true).eligible) continue;
        if (lostConsent) {
          if (task.taskCreationState !== "finalized") continue;
          const notice = await taskReadyOperation(rpcSessionId, request.eventId, "warn-if-lost");
          if (notice.status === "warn" && inWorkspace()) {
            dispatch(
              notificationPush({
                id: `task-ready-${request.eventId}`,
                type: "warning",
                message: `${task.id}: Autostart was unavailable. Use Start in Kanban.`,
              }),
            );
          }
          continue;
        }
      }
      const claim = await taskReadyOperation(
        rpcSessionId,
        request.eventId,
        produce ? "idle-claim" : "claim",
      );
      if (claim.status === "already-consumed" || (produce && claim.status === "skipped")) continue;
      let result = claim;
      if (claim.status === "claimed") {
        try {
          const workspace = await scanCurrentWorkspace([taskPath]);
          if (workspace?.root !== request.workspaceRoot || !inWorkspace())
            throw new Error("Workspace changed.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((candidate) => candidate.path === taskPath);
          if (!task) throw new Error("Created ticket is no longer visible.");
          await dispatch(
            startKanbanSchedulerDispatcher({
              task,
              guidedReady: { rpcSessionId, eventId: request.eventId },
              sessionOverrides: claim.implementationOverrides,
              navigation: { stayInKanban: true },
            }),
          ).unwrap();
          try {
            result = await taskReadyOperation(rpcSessionId, request.eventId, "finish", "started");
          } catch {
            continue;
          }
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
