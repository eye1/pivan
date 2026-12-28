import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskStarts, taskStartOperation } from "../../../services/taskStart";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import {
  resumeKanbanSchedulerDispatcher,
  startKanbanSideSession,
  startKanbanSchedulerDispatcher,
} from "../state/kanbanThunks";
import type { RootState } from "../../../store/store";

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
      if (["already-consumed", "applied", "live-session"].includes(result.status)) continue;
      if (result.status === "rejected" && result.refusedDuringHelperWait) {
        healthy = false;
        continue;
      }
      if (result.status === "claimed") {
        try {
          const workspace = await scanCurrentWorkspace(
            result.taskPath ? [result.taskPath] : undefined,
          );
          if (
            workspace?.root !== workspaceRoot ||
            (getState() as RootState).workspace.summary?.root !== workspaceRoot
          )
            throw new Error("Workspace changed before requested start.");
          const task = workspace.epics
            .flatMap((epic) => epic.tasks)
            .find((task) => task.path === result.taskPath);
          if (!task) throw new Error("Requested task no longer exists.");
          if (result.action === "review" || result.action === "friction") {
            await dispatch(
              startKanbanSideSession(
                result.action === "review"
                  ? { task, claim, action: "review", request: result.reviewRequest ?? "" }
                  : { task, claim, action: "friction" },
              ),
            ).unwrap();
          } else if (result.action === "resume") {
            await dispatch(
              resumeKanbanSchedulerDispatcher({
                task,
                taskStartClaim: claim,
                restore: { sendContinue: false },
              }),
            ).unwrap();
          } else {
            await dispatch(
              startKanbanSchedulerDispatcher({
                task,
                taskStartClaim: claim,
                navigation: { stayInKanban: true },
              }),
            ).unwrap();
          }
          result = await taskStartOperation(claim, "finish", "started");
        } catch (error) {
          result = await taskStartOperation(claim, "finish", "uncertain").catch(() => ({
            status: "uncertain",
          }));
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
            message: `Task ${result.action ?? "start"} ${result.status}. ${result.message ?? "Inspect retained request/target session evidence; never blindly retry."}`,
          }),
        );
      }
    }
    return healthy;
  },
);
