import type { TaskSummary } from "../types";

export function isTaskCreationFinalized(task: Pick<TaskSummary, "taskCreationState">) {
  return task.taskCreationState !== "creating";
}

export function taskCreationNotFinalizedReason() {
  return "Task creation is not finalized; wait for full ticket expansion before starting it.";
}
