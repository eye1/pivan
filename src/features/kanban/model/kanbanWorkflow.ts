import type { TaskSummary } from "../../../types";

import {
  isProposedTask,
  isTaskCreationFinalized,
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

  if (isProposedTask(task)) {
    reasons.push(taskProposalNotApprovedReason());
  } else if (!isTaskCreationFinalized(task)) {
    reasons.push(taskCreationNotFinalizedReason());
  }
  if (task.kanban) reasons.push("Kanban run metadata is already initialized.");
  if (TERMINAL_STATUS_MARKERS.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not runnable: ${status || "unknown"}.`);
  }
  if (task.lock) reasons.push(`Task is already locked by ${task.lock.owner}.`);
  if (schedulerState === "starting" || schedulerState === "running") {
    reasons.push(`Task run ${task.kanban?.scheduler?.runId ?? "unknown"} is already active.`);
  }

  return { eligible: reasons.length === 0, reasons };
}
