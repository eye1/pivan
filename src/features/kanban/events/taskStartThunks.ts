import { createAsyncThunk } from "@reduxjs/toolkit";
import { formatError } from "../../../lib/format";
import { pendingTaskStarts, taskStartOperation } from "../../../services/taskStart";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { startKanbanSchedulerDispatcher } from "../state/kanbanThunks";
import type { RootState } from "../../../store/store";
import type { TaskStartResult } from "../../../services/taskStart";

type PendingTaskStart = Awaited<ReturnType<typeof pendingTaskStarts>>[number];

const retainedEvidenceFallback =
  "Inspect retained request/target session evidence; never blindly retry.";

function shellQuote(value: string): string {
  return `"${value.replace(/["\\$`]/g, "\\$&")}"`;
}

function isMissingSourceAliasMessage(message?: string): boolean {
  const normalized = message?.toLowerCase() ?? "";
  return (
    normalized.includes("missing task-owned source alias") ||
    normalized.includes("missing task source alias") ||
    (normalized.includes("source alias") && normalized.includes("task-source-setup"))
  );
}

function formatTaskStartWarning(
  operationLabel: string,
  request: PendingTaskStart,
  result: TaskStartResult,
): string {
  if (
    request.kind === "check" &&
    result.status === "rejected" &&
    isMissingSourceAliasMessage(result.message)
  ) {
    const taskPath = result.taskPath ?? request.taskPath;
    const setupCommand = taskPath
      ? `pivan-harness task-source-setup ${shellQuote(taskPath)}`
      : "pivan-harness task-source-setup <task-path>";
    const taskContext = taskPath ? "this task" : "the affected task";
    return `${operationLabel} rejected. The local check did not start, so no validation evidence was recorded. The task-owned source alias is missing because source setup has not run or the alias is unavailable for ${taskContext}. Run \`${setupCommand}\`, then retry the intended local check under the same task authority. Native detail: ${result.message}`;
  }
  return `${operationLabel} ${result.status}. ${result.message ?? retainedEvidenceFallback}`;
}

/** App-owned reconciliation; the caller stays active and navigation never changes. */
export const reconcileTaskStarts = createAsyncThunk<void, { workspaceRoot: string }>(
  "kanban/reconcileTaskStarts",
  async ({ workspaceRoot }, { dispatch, getState }) => {
    for (const request of await pendingTaskStarts()) {
      if (
        request.workspaceRoot !== workspaceRoot ||
        (getState() as RootState).workspace.summary?.root !== workspaceRoot
      )
        continue;
      const operationLabel = {
        start: "Task start",
        continue: "Same-worker continuation",
        check: "Local check",
        recover: "Same-worker repair",
      }[request.kind ?? "start"];
      const claim = { sessionId: request.rpcSessionId, requestId: request.id };
      let result = await taskStartOperation(claim, "claim");
      if (
        result.status === "already-consumed" ||
        result.status === "applied" ||
        result.status === "evidence-recorded" ||
        result.status === "checking"
      )
        continue;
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
            message: formatTaskStartWarning(operationLabel, request, result),
          }),
        );
    }
  },
);
