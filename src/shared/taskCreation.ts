/** Shared pure creation-state contract; absent/legacy state remains finalized. */
export function isTaskCreationFinalized(task: { taskCreationState?: string | null }) {
  return task.taskCreationState !== "creating";
}

export function taskCreationNotFinalizedReason() {
  return "Task creation is not finalized; wait for full ticket expansion before starting it.";
}
