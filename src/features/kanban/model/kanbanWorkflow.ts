import type { TaskSummary } from "../../../types";

import {
  isTaskCreationFinalized,
  isProposedTask,
  taskCreationNotFinalizedReason,
  taskProposalNotApprovedReason,
} from "../../../shared/taskCreation";

const TERMINAL_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];

export type KanbanStartWorkflowEligibility = {
  eligible: boolean;
  reasons: string[];
};

export function deriveStartWorkflowEligibility(task: TaskSummary): KanbanStartWorkflowEligibility {
  const reasons: string[] = [];
  const status = task.statusText ?? "";
  const schedulerState = task.kanban?.scheduler?.runState;

  if (!isTaskCreationFinalized(task)) reasons.push(taskCreationNotFinalizedReason());
  if (isProposedTask(task)) reasons.push(taskProposalNotApprovedReason());
  if (task.kanban) reasons.push("Kanban run metadata is already initialized.");
  if (TERMINAL_STATUS_MARKERS.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not runnable: ${status || "unknown"}.`);
  }
  if (task.lock)
    reasons.push(
      `Task is assigned to ${task.lock.owner}; release that assignment before a fresh Start.`,
    );
  if (schedulerState === "starting" || schedulerState === "running") {
    reasons.push(`Task run ${task.kanban?.scheduler?.runId ?? "unknown"} is already active.`);
  }

  return { eligible: reasons.length === 0, reasons };
}
