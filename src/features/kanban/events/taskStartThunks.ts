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

function isChangedCheckDefinitionMessage(message?: string): boolean {
  const normalized = message?.toLowerCase() ?? "";
  return (
    normalized.includes("check definition changed") ||
    normalized.includes("cannot supersede another command or purpose")
  );
}

function isRecoveryCapacityMessage(message?: string): boolean {
  const normalized = message?.toLowerCase() ?? "";
  return (
    normalized.includes("recovery request consumed") ||
    normalized.includes("busy or at capacity") ||
    (normalized.includes("at capacity") && normalized.includes("retained outcome"))
  );
}

function nativeDetail(message?: string): string {
  return message ? ` Native detail: ${message}` : "";
}

function isLocalValidationRecoveryRequest(request: PendingTaskStart): boolean {
  return request.kind === "check" || request.kind === "recover";
}

function formatTaskStartWarning(
  operationLabel: string,
  request: PendingTaskStart,
  result: TaskStartResult,
): string {
  if (result.status === "rejected" && isLocalValidationRecoveryRequest(request)) {
    if (request.kind === "check" && isMissingSourceAliasMessage(result.message)) {
      const taskPath = result.taskPath ?? request.taskPath;
      const setupCommand = taskPath
        ? `pivan-harness task-source-setup ${shellQuote(taskPath)}`
        : "pivan-harness task-source-setup <task-path>";
      const taskContext = taskPath ? "this task" : "the affected task";
      return `${operationLabel} rejected. The local check did not start, so no validation evidence was recorded. The task-owned source alias is missing because source setup has not run or the alias is unavailable for ${taskContext}. Run \`${setupCommand}\`, then retry the intended local check under the same task authority. Native detail: ${result.message}`;
    }
    if (isChangedCheckDefinitionMessage(result.message)) {
      return `${operationLabel} rejected. Pivan rejected this local validation request before accepting it as evidence because it changes an existing check definition. The requirement ID is immutable: rerun the original kind, repository and command to update that same requirement, or use a new requirement ID for a different command or purpose. The current task/check state is unchanged; this did not pass validation.${nativeDetail(result.message)}`;
    }
    if (isRecoveryCapacityMessage(result.message)) {
      return `${operationLabel} rejected. Pivan rejected this validation recovery request before treating recovery as successful because the request was already consumed, another recovery is in flight, or the native recovery lane is at capacity. The task/check state remains protected; this did not pass validation or clear a failed recovery. Inspect the retained outcome/details instead of retrying blindly.${nativeDetail(result.message)}`;
    }
    if (request.kind === "check") {
      return `${operationLabel} rejected. Pivan rejected this local validation/recovery request before accepting it as evidence. The task/check state remains unchanged; this did not pass validation. Inspect the retained detail, resume or continue only through the supported task route, or resolve the real blocker before rerunning the original check.${nativeDetail(result.message)}`;
    }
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
